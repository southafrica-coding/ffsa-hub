import { createAdminClient } from "@/lib/supabase/admin";
import type { Db } from "@/lib/departments/receipts-545";
import { NextResponse } from "next/server";
import { badRequest, readJson } from "@/lib/departments/http";
import {
  RECEIPT_COLUMNS_545,
  isUuid,
  loadSplits,
  loadUserNames,
  pick,
  writeReceiptAudit,
  type ReceiptRow545,
  type SplitRow,
} from "@/lib/departments/receipts-545";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";
import {
  BANK_FEED_SKIP_REASON,
  BANK_FEED_SKIP_STATUS,
  cashAccountCode,
  createXeroReceiptDraft,
  xeroDraftsEnabled,
  type XeroDraftLine,
} from "@/lib/finance/xero-receipt-drafts";
import { financeDbError } from "../_lib";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

interface ItemResult {
  receiptId: string;
  status: string | null;
  approved: boolean;
  error?: string;
  xero?: {
    attempted: boolean;
    synced: boolean;
    kind?: "bill" | "spend_money";
    xeroRef?: string | null;
    skipped?: string;
    error?: string;
    xeroSyncStatus?: string;
    xeroSkippedReason?: string;
    xeroSynced?: boolean;
  };
}

/**
 * POST /api/finance/receipts/batch-approve { receiptIds: string[], syncToXero?: boolean, note?: string }
 * Finance staff approve submitted receipts straight from the Coreen queue.
 * needs_info receipts are not approvable (per-item error "needs_info"); they must be completed and resubmitted first.
 * If any selected receipt was submitted by the approver the whole batch is refused (403).
 */
export async function POST(request: Request) {
  const fin = await openFinance("write");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  const parsed = await readJson(request);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== "object") return badRequest("Invalid JSON body");
  const b = parsed.value as Record<string, unknown>;
  const idsRaw = pick<unknown>(b, "receiptIds", "receipt_ids");
  if (!Array.isArray(idsRaw) || idsRaw.length === 0) return badRequest("receiptIds must be a non-empty array");
  if (idsRaw.length > 100) return badRequest("receiptIds can have at most 100 ids");
  if (!idsRaw.every(isUuid)) return badRequest("receiptIds must be uuids");
  const ids = Array.from(new Set(idsRaw as string[]));
  const syncToXero = pick<unknown>(b, "syncToXero", "sync_to_xero") === true;
  const note = typeof b.note === "string" ? b.note.trim().slice(0, 500) || null : null;

  const { data, error } = await admin.from("department_receipts").select(RECEIPT_COLUMNS_545).in("id", ids);
  if (error) return financeDbError(error);
  const rows = (data ?? []) as ReceiptRow545[];
  const byId = new Map(rows.map((r) => [r.id, r]));

  const own = rows.filter((r) => r.submitted_by === fin.userId).map((r) => r.id);
  if (own.length) {
    return NextResponse.json({ error: "You cannot approve a receipt you submitted", receiptIds: own }, { status: 403 });
  }

  const splitMap = syncToXero ? (await loadSplits(admin, ids)).splits : new Map<string, SplitRow[]>();
  const results: ItemResult[] = [];
  for (const id of ids) {
    const r = byId.get(id);
    if (!r) {
      results.push({ receiptId: id, status: null, approved: false, error: "not_found" });
      continue;
    }
    if (r.status === "needs_info") {
      results.push({ receiptId: id, status: r.status, approved: false, error: "needs_info" });
      continue;
    }
    if (r.status !== "submitted") {
      results.push({ receiptId: id, status: r.status, approved: false, error: `already_${r.status}` });
      continue;
    }
    const decidedAt = new Date().toISOString();
    const { data: claimed, error: claimErr } = await admin
      .from("department_receipts")
      .update({ status: "approved", reviewed_by: fin.userId, reviewed_at: decidedAt, decision_note: note })
      .eq("id", id)
      .eq("status", "submitted")
      .select(RECEIPT_COLUMNS_545);
    if (claimErr) {
      results.push({ receiptId: id, status: r.status, approved: false, error: "update_failed" });
      continue;
    }
    let current = ((claimed ?? []) as ReceiptRow545[])[0];
    if (!current) {
      results.push({ receiptId: id, status: r.status, approved: false, error: "decided_by_someone_else" });
      continue;
    }
    await writeReceiptAudit(admin, id, fin.userId, "approved", { batch: true, note, sync_to_xero: syncToXero });

    const item: ItemResult = { receiptId: id, status: current.status, approved: true };
    if (syncToXero) {
      item.xero = await syncOne(admin, current, splitMap.get(id) ?? [], fin.userId);
      if (item.xero.synced) item.status = "synced_xero";
      current = { ...current };
    }
    results.push(item);
  }

  return NextResponse.json({
    results,
    approvedCount: results.filter((x) => x.approved).length,
    syncedCount: results.filter((x) => x.xero?.synced).length,
    xeroDraftsEnabled: xeroDraftsEnabled(),
  });
}

async function syncOne(admin: Parameters<typeof loadSplits>[0], r: ReceiptRow545, splits: SplitRow[], actor: string): Promise<NonNullable<ItemResult["xero"]>> {
  // Base-card spend is reconciled from the FNB bank feeds in Xero, so never create a Spend Money for it.
  if (r.payment_method === "base_card") {
    return {
      attempted: false,
      synced: false,
      xeroSynced: false,
      skipped: BANK_FEED_SKIP_STATUS,
      xeroSyncStatus: BANK_FEED_SKIP_STATUS,
      xeroSkippedReason: BANK_FEED_SKIP_REASON,
      xeroRef: null,
    };
  }
  if (!xeroDraftsEnabled()) return { attempted: false, synced: false, skipped: "feature_disabled", xeroRef: null };
  const kind: "bill" | "spend_money" = r.payment_method === "personal_reimbursement" ? "bill" : "spend_money";
  let bankAccountCode: string | null = null;
  let bankAccountId: string | null = null;
  if (kind === "spend_money" && r.payment_method === "cash") {
    // Cash has no card: post to 5160 CASHBOOK (or the configured cash account).
    bankAccountCode = cashAccountCode();
  } else if (kind === "spend_money" && r.payment_card_id) {
    const { data: card } = await admin.from("base_payment_cards").select("xero_bank_account_code, xero_bank_account_id").eq("id", r.payment_card_id).maybeSingle();
    bankAccountCode = card?.xero_bank_account_code ?? null;
    bankAccountId = card?.xero_bank_account_id ?? null;
  }
  let contactName = r.merchant;
  if (kind === "bill") {
    const owedTo = r.reimbursement_owed_to_user_id ?? r.submitted_by;
    contactName = (await loadUserNames(admin, [owedTo])).get(owedTo) || r.merchant;
  }
  const lines: XeroDraftLine[] = splits.length
    ? splits.map((s) => ({
        description: s.description || `${r.merchant} (split)`,
        amountCents: Number(s.amount_cents),
        accountCode: s.xero_account_code || r.xero_account_code || "",
        taxType: r.xero_tax_type,
        trackingCategory: r.xero_tracking_category,
        trackingOption: s.xero_tracking_option || r.xero_tracking_option,
      }))
    : [
        {
          description: `${r.merchant}${r.purchase_kind ? ` — ${r.purchase_kind}` : ""}`,
          amountCents: Number(r.amount_cents),
          accountCode: r.xero_account_code || "",
          taxType: r.xero_tax_type,
          trackingCategory: r.xero_tracking_category,
          trackingOption: r.xero_tracking_option,
        },
      ];
  const res = await createXeroReceiptDraft(admin, {
    kind,
    contactName,
    date: r.receipt_date,
    reference: `HUB-${r.id.slice(0, 8).toUpperCase()}`,
    currency: r.currency,
    bankAccountCode,
    bankAccountId,
    lines,
  });
  if (!res.ok) return { attempted: !res.skipped, synced: false, kind, xeroRef: null, skipped: res.skipped, error: res.skipped ? undefined : res.error };
  const { error } = await admin
    .from("department_receipts")
    .update({ status: "synced_xero", xero_ref: res.xeroRef, xero_synced_at: new Date().toISOString() })
    .eq("id", r.id)
    .eq("status", "approved");
  if (error) return { attempted: true, synced: false, kind, xeroRef: res.xeroRef, error: "Created in Xero but could not record the Xero reference" };
  await writeReceiptAudit(admin, r.id, actor, "synced_xero", { xero_ref: res.xeroRef, kind });
  return { attempted: true, synced: true, kind, xeroRef: res.xeroRef };
}
