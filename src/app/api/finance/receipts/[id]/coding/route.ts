import { createAdminClient } from "@/lib/supabase/admin";
import { NextResponse } from "next/server";
import { badRequest, notFound, readJson } from "@/lib/departments/http";
import {
  RECEIPT_COLUMNS_545,
  SPLIT_COLUMNS,
  isPaymentMethod,
  isIsoDate,
  isUuid,
  loadSplits,
  MAX_RECEIPT_AMOUNT_CENTS_545,
  withDetailsConfirmed,
  optionalText,
  optionalUuid,
  pick,
  receiptToDto545,
  writeReceiptAudit,
  type Db,
  type ReceiptRow545,
  type SplitRow,
  safeDuplicate,
} from "@/lib/departments/receipts-545";
import { parseSplits, type SplitInput } from "@/app/api/departments/[slug]/receipts/_extras";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";
import { findPotentialDuplicate } from "@/lib/departments/receipt-files";
import { findMatchingRule, RULE_COLUMNS } from "@/app/api/finance/xero/rules/_lib";
import { financeDbError } from "../../_lib";

export const dynamic = "force-dynamic";

function splitInsertRows(receiptId: string, splits: SplitInput[]) {
  return splits.map((s, i) => ({
    receipt_id: receiptId,
    department_id: s.departmentId,
    budget_line_id: s.budgetLineId,
    description: s.description,
    amount_cents: s.amountCents,
    xero_account_code: s.xeroAccountCode,
    xero_tracking_option: s.xeroTrackingOption,
    sort_order: i,
  }));
}

function oldSplitRows(receiptId: string, old: SplitRow[]) {
  return old.map((s) => ({
    receipt_id: receiptId,
    department_id: s.department_id,
    budget_line_id: s.budget_line_id,
    description: s.description,
    amount_cents: s.amount_cents,
    xero_account_code: s.xero_account_code,
    xero_tracking_option: s.xero_tracking_option,
    sort_order: s.sort_order,
  }));
}

/**
 * M2 (review afdc34d0): 545's deferred split-sum triggers fire at the end of each PostgREST call.
 * When amount_cents changes and a new split set (or a clear) is supplied, the only safe order is:
 * delete the old splits -> update the parent -> insert the new splits.
 * Best-effort rollback: a failed parent update restores the old splits; a failed insert also reverts the parent fields.
 */
async function replaceSplitsAroundAmountChange(
  admin: Db,
  receipt: ReceiptRow545,
  patch: Record<string, unknown>,
  splits: SplitInput[]
): Promise<{ updated: ReceiptRow545 | null; error: unknown }> {
  const id = receipt.id;
  const before = await loadSplits(admin, [id]);
  if (before.error) return { updated: null, error: before.error };
  const old = before.splits.get(id) ?? [];
  const restoreOld = async () => {
    if (old.length) await admin.from("department_receipt_splits").insert(oldSplitRows(id, old));
  };

  const { error: delErr } = await admin.from("department_receipt_splits").delete().eq("receipt_id", id);
  if (delErr) return { updated: null, error: delErr };

  let updated = receipt;
  if (Object.keys(patch).length) {
    const { data, error } = await admin.from("department_receipts").update(patch).eq("id", id).select(RECEIPT_COLUMNS_545);
    if (error || !((data ?? []) as unknown[]).length) {
      await restoreOld();
      return { updated: null, error: error ?? { message: "receipt update returned no row" } };
    }
    updated = (data as ReceiptRow545[])[0];
  }

  if (splits.length) {
    const { error: insErr } = await admin.from("department_receipt_splits").insert(splitInsertRows(id, splits));
    if (insErr) {
      const revert: Record<string, unknown> = {};
      for (const k of Object.keys(patch)) revert[k] = (receipt as unknown as Record<string, unknown>)[k] ?? null;
      if (Object.keys(revert).length) await admin.from("department_receipts").update(revert).eq("id", id);
      await admin.from("department_receipt_splits").delete().eq("receipt_id", id);
      await restoreOld();
      return { updated: null, error: insErr };
    }
  }
  return { updated, error: null };
}

async function replaceSplits(admin: Db, receiptId: string, splits: SplitInput[]): Promise<{ error: unknown }> {
  const before = await loadSplits(admin, [receiptId]);
  if (before.error) return { error: before.error };
  const old = before.splits.get(receiptId) ?? [];
  const { error: delErr } = await admin.from("department_receipt_splits").delete().eq("receipt_id", receiptId);
  if (delErr) return { error: delErr };
  if (splits.length === 0) return { error: null };
  const { error: insErr } = await admin.from("department_receipt_splits").insert(
    splits.map((s, i) => ({
      receipt_id: receiptId,
      department_id: s.departmentId,
      budget_line_id: s.budgetLineId,
      description: s.description,
      amount_cents: s.amountCents,
      xero_account_code: s.xeroAccountCode,
      xero_tracking_option: s.xeroTrackingOption,
      sort_order: i,
    }))
  );
  if (insErr && old.length) {
    // Best effort restore so a failed replace does not lose the previous splits.
    await admin.from("department_receipt_splits").insert(
      old.map((s: SplitRow) => ({
        receipt_id: receiptId,
        department_id: s.department_id,
        budget_line_id: s.budget_line_id,
        description: s.description,
        amount_cents: s.amount_cents,
        xero_account_code: s.xero_account_code,
        xero_tracking_option: s.xero_tracking_option,
        sort_order: s.sort_order,
      }))
    );
  }
  return { error: insErr };
}

/**
 * PATCH /api/finance/receipts/[id]/coding — finance staff inline recode.
 * { xeroAccountCode?, xeroTrackingCategory?, xeroTrackingOption?, xeroTaxType?, budgetLineId?,
 *   paymentCardId?, paymentMethod?, purchaseKind?, dismissDuplicate?, splits?, rememberRule? }
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const fin = await openFinance("write");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  if (!isUuid(id)) return notFound("Receipt not found");
  const parsed = await readJson(request);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== "object") return badRequest("Invalid JSON body");
  const b = parsed.value as Record<string, unknown>;

  const { data: existing, error: loadErr } = await admin.from("department_receipts").select(RECEIPT_COLUMNS_545).eq("id", id).maybeSingle();
  if (loadErr) return financeDbError(loadErr);
  if (!existing) return notFound("Receipt not found");
  const receipt = existing as ReceiptRow545;

  const patch: Record<string, unknown> = {};
  let codingChanged = false;
  let contentChanged = false;
  let newAmount = Number(receipt.amount_cents);

  // M1: finance may correct amount / merchant / receipt date (not once synced to Xero).
  const amt = pick<unknown>(b, "amountCents", "amount_cents");
  if (amt !== undefined) {
    const n = Number(amt);
    if (!Number.isInteger(n) || n <= 0 || n > MAX_RECEIPT_AMOUNT_CENTS_545) return badRequest("amountCents must be a positive integer in cents");
    patch.amount_cents = n;
    newAmount = n;
    contentChanged = true;
  }
  if (b.merchant !== undefined) {
    const m = typeof b.merchant === "string" ? b.merchant.trim() : "";
    if (!m || m.length > 160) return badRequest("merchant is required and must be 160 characters or fewer");
    patch.merchant = m;
    contentChanged = true;
  }
  const rd = pick<unknown>(b, "receiptDate", "receipt_date");
  if (rd !== undefined) {
    if (!isIsoDate(rd)) return badRequest("receiptDate must be a valid YYYY-MM-DD date");
    patch.receipt_date = rd;
    contentChanged = true;
  }
  if (contentChanged) {
    if (receipt.status === "synced_xero") return NextResponse.json({ error: "A receipt synced to Xero cannot be edited" }, { status: 409 });
    patch.ocr_extracted_json = withDetailsConfirmed(receipt.ocr_extracted_json);
  }
  for (const [camel, snake, max] of [
    ["xeroAccountCode", "xero_account_code", 50],
    ["xeroTrackingCategory", "xero_tracking_category", 200],
    ["xeroTrackingOption", "xero_tracking_option", 200],
    ["xeroTaxType", "xero_tax_type", 50],
    ["purchaseKind", "purchase_kind", 64],
  ] as const) {
    const v = pick(b, camel, snake);
    if (v === undefined) continue;
    const t = optionalText(v, max);
    if (!t.ok) return badRequest(`${camel} must be ${max} characters or fewer`);
    patch[snake] = t.value;
    if (snake !== "purchase_kind") codingChanged = true;
  }
  const bl = pick(b, "budgetLineId", "budget_line_id");
  if (bl !== undefined) {
    const v = optionalUuid(bl);
    if (!v.ok) return badRequest("budgetLineId must be a uuid or null");
    if (v.value) {
      const { data: line, error } = await admin.from("department_budget_lines").select("id, department_id").eq("id", v.value).maybeSingle();
      if (error) return financeDbError(error);
      if (!line || line.department_id !== receipt.department_id) return badRequest("budgetLineId must be a budget line of the receipt's department");
    }
    patch.budget_line_id = v.value;
    codingChanged = true;
  }
  const pm = pick(b, "paymentMethod", "payment_method");
  let method = receipt.payment_method;
  if (pm !== undefined) {
    if (!isPaymentMethod(pm)) return badRequest("paymentMethod must be base_card, cash, or personal_reimbursement");
    if (receipt.reimbursement_status === "paid" && pm !== "personal_reimbursement") return badRequest("A paid reimbursement cannot change payment method");
    method = pm;
    patch.payment_method = pm;
    if (pm === "personal_reimbursement" && !receipt.reimbursement_owed_to_user_id) patch.reimbursement_owed_to_user_id = receipt.submitted_by;
    if (pm !== "personal_reimbursement") patch.reimbursement_owed_to_user_id = null;
    if (pm !== "base_card") patch.payment_card_id = null;
  }
  const pc = pick(b, "paymentCardId", "payment_card_id");
  if (pc !== undefined) {
    const v = optionalUuid(pc);
    if (!v.ok) return badRequest("paymentCardId must be a uuid or null");
    if (v.value) {
      if (method !== "base_card") return badRequest("paymentCardId is only allowed when paymentMethod is base_card");
      const { data: card, error } = await admin.from("base_payment_cards").select("id").eq("id", v.value).maybeSingle();
      if (error) return financeDbError(error);
      if (!card) return badRequest("paymentCardId must be a base card");
    }
    patch.payment_card_id = v.value;
  }
  const dismiss = pick<unknown>(b, "dismissDuplicate", "dismiss_duplicate");
  if (dismiss !== undefined) {
    if (typeof dismiss !== "boolean") return badRequest("dismissDuplicate must be true or false");
    patch.is_duplicate_dismissed = dismiss;
  }
  if (codingChanged) {
    if (receipt.status === "synced_xero") return NextResponse.json({ error: "A receipt synced to Xero cannot be recoded" }, { status: 409 });
    patch.xero_mapping_source = "manual";
  }

  let splits: SplitInput[] | undefined;
  if (b.splits !== undefined) {
    if (receipt.status === "synced_xero") return NextResponse.json({ error: "Splits cannot change after the receipt is synced to Xero" }, { status: 409 });
    if (b.splits === null) splits = [];
    else {
      const s = parseSplits(b.splits, newAmount, receipt.department_id);
      if (!s.ok) return badRequest(s.error);
      splits = s.data;
    }
    for (const s of splits) {
      if (s.budgetLineId) {
        const { data: line } = await admin.from("department_budget_lines").select("id, department_id").eq("id", s.budgetLineId).maybeSingle();
        if (!line || line.department_id !== s.departmentId) return badRequest("Each split's budgetLineId must belong to that split's department");
      }
    }
  }
  // Amount changed while splits exist and no new split set was supplied: existing splits must still add up.
  if (splits === undefined && newAmount !== Number(receipt.amount_cents)) {
    const existingSplits = (await loadSplits(admin, [id])).splits.get(id) ?? [];
    const sum = existingSplits.reduce((t, x) => t + Number(x.amount_cents), 0);
    if (existingSplits.length && sum !== newAmount) {
      return badRequest("Split amounts (" + sum + ") must add up to the new receipt amount (" + newAmount + "); send splits[] with the new amount");
    }
  }
  const remember = pick<unknown>(b, "rememberRule", "remember_rule") === true;
  if (Object.keys(patch).length === 0 && splits === undefined && !remember) return badRequest("Nothing to update");

  let updated = receipt;
  const amountChanged = patch.amount_cents !== undefined && Number(patch.amount_cents) !== Number(receipt.amount_cents);
  if (splits !== undefined && amountChanged) {
    // M2: delete old splits -> update parent amount -> insert new splits.
    const res = await replaceSplitsAroundAmountChange(admin, receipt, patch, splits);
    if (res.error) return financeDbError(res.error);
    updated = res.updated ?? receipt;
    await writeReceiptAudit(admin, id, fin.userId, "split_updated", { split_count: splits.length });
  } else {
    if (Object.keys(patch).length) {
      const { data, error } = await admin.from("department_receipts").update(patch).eq("id", id).select(RECEIPT_COLUMNS_545);
      if (error) return financeDbError(error);
      updated = ((data ?? []) as ReceiptRow545[])[0] ?? receipt;
    }
    if (splits !== undefined) {
      const res = await replaceSplits(admin, id, splits);
      if (res.error) return financeDbError(res.error);
      await writeReceiptAudit(admin, id, fin.userId, "split_updated", { split_count: splits.length });
    }
  }

  let rule: unknown = null;
  if (remember) {
    const code = (updated.xero_account_code ?? "").trim();
    const kind = (updated.purchase_kind ?? updated.category ?? "").trim();
    if (!code) return badRequest("rememberRule needs a Xero account code on the receipt");
    if (!kind) return badRequest("rememberRule needs a purchase kind or category on the receipt");
    const pattern = updated.merchant?.trim() || null;
    const found = await findMatchingRule(admin, updated.department_id, kind, pattern);
    if (found.error) return financeDbError(found.error);
    const values = {
      department_id: updated.department_id,
      purchase_kind: kind.slice(0, 64),
      merchant_pattern: pattern ? pattern.slice(0, 200) : null,
      xero_account_code: code,
      xero_tracking_option: updated.xero_tracking_option ?? null,
      confidence: 1,
      updated_by: fin.userId,
    };
    const res = found.rule
      ? await admin.from("receipt_category_xero_rules").update(values).eq("id", found.rule.id).select(RULE_COLUMNS).single()
      : await admin.from("receipt_category_xero_rules").insert(values).select(RULE_COLUMNS).single();
    if (res.error) return financeDbError(res.error);
    rule = res.data;
  }

  if (codingChanged || patch.payment_method !== undefined || patch.payment_card_id !== undefined || patch.purchase_kind !== undefined) {
    await writeReceiptAudit(admin, id, fin.userId, "recoded", {
      xero_account_code: updated.xero_account_code,
      xero_tracking_option: updated.xero_tracking_option,
      xero_tax_type: updated.xero_tax_type,
      budget_line_id: updated.budget_line_id,
      remembered_rule: remember,
    });
  }
  if (patch.is_duplicate_dismissed === true) await writeReceiptAudit(admin, id, fin.userId, "duplicate_dismissed", {});
  if (contentChanged) {
    await writeReceiptAudit(admin, id, fin.userId, "updated", {
      amount_cents: { from: receipt.amount_cents, to: updated.amount_cents },
      merchant: { from: receipt.merchant, to: updated.merchant },
      receipt_date: { from: receipt.receipt_date, to: updated.receipt_date },
    });
    if (!updated.is_duplicate_dismissed) {
      const dup = await safeDuplicate(() => findPotentialDuplicate(admin, { fileSha256: null, merchant: updated.merchant, amountCents: Number(updated.amount_cents), receiptDate: updated.receipt_date, excludeId: id }));
      const dupId = dup.match?.id ?? null;
      if (!dup.error && dupId !== (updated.potential_duplicate_of_id ?? null) && (dupId || updated.potential_duplicate_of_id)) {
        const { data: d2 } = await admin.from("department_receipts").update({ potential_duplicate_of_id: dupId }).eq("id", id).select(RECEIPT_COLUMNS_545);
        if ((d2 ?? [])[0]) updated = (d2 as ReceiptRow545[])[0];
      }
    }
  }

  const splitRows = (await loadSplits(admin, [id])).splits.get(id) ?? [];
  void SPLIT_COLUMNS;
  return NextResponse.json({ receipt: receiptToDto545(updated, undefined, splitRows), rememberedRule: rule });
}
