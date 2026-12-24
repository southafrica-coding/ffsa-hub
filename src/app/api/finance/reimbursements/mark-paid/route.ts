import { createAdminClient } from "@/lib/supabase/admin";
import type { Db } from "@/lib/departments/receipts-545";
import { NextResponse } from "next/server";
import { badRequest, readJson } from "@/lib/departments/http";
import { RECEIPT_COLUMNS_545, isUuid, pick, writeReceiptAudit, type ReceiptRow545 } from "@/lib/departments/receipts-545";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";
import { financeDbError } from "../../receipts/_lib";

export const dynamic = "force-dynamic";

/** POST { receiptIds: string[], reference: string, paidAt?: ISO datetime } — finance marks reimbursements paid. */
export async function POST(request: Request) {
  const fin = await openFinance("write");
  if (!isFinanceOpen(fin)) return fin.response;
  const admin = createAdminClient() as Db;
  const parsed = await readJson(request);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== "object") return badRequest("Invalid JSON body");
  const b = parsed.value as Record<string, unknown>;
  const idsRaw = pick<unknown>(b, "receiptIds", "receipt_ids");
  if (!Array.isArray(idsRaw) || !idsRaw.length) return badRequest("receiptIds must be a non-empty array");
  if (idsRaw.length > 200 || !idsRaw.every(isUuid)) return badRequest("receiptIds must be at most 200 uuids");
  const ids = Array.from(new Set(idsRaw as string[]));
  const reference = typeof b.reference === "string" ? b.reference.trim() : "";
  if (!reference || reference.length > 200) return badRequest("reference is required and must be 200 characters or fewer");
  const paidAtRaw = pick<unknown>(b, "paidAt", "paid_at");
  let paidAt = new Date().toISOString();
  if (paidAtRaw !== undefined && paidAtRaw !== null) {
    const d = new Date(String(paidAtRaw));
    if (Number.isNaN(d.getTime())) return badRequest("paidAt must be a valid date");
    paidAt = d.toISOString();
  }

  const { data, error } = await admin.from("department_receipts").select(RECEIPT_COLUMNS_545).in("id", ids);
  if (error) return financeDbError(error);
  const byId = new Map(((data ?? []) as ReceiptRow545[]).map((r) => [r.id, r]));
  const results: Array<{ receiptId: string; paid: boolean; error?: string }> = [];
  for (const id of ids) {
    const r = byId.get(id);
    if (!r) { results.push({ receiptId: id, paid: false, error: "not_found" }); continue; }
    if (r.payment_method !== "personal_reimbursement") { results.push({ receiptId: id, paid: false, error: "not_a_reimbursement" }); continue; }
    if (r.status !== "approved" && r.status !== "synced_xero") { results.push({ receiptId: id, paid: false, error: `not_approved_${r.status}` }); continue; }
    if (r.reimbursement_status === "paid") { results.push({ receiptId: id, paid: false, error: "already_paid" }); continue; }
    const { data: upd, error: upErr } = await admin
      .from("department_receipts")
      .update({ reimbursement_status: "paid", reimbursed_at: paidAt, reimbursed_by: fin.userId, reimbursement_reference: reference })
      .eq("id", id)
      .eq("reimbursement_status", "owed")
      .select("id");
    if (upErr) { results.push({ receiptId: id, paid: false, error: "update_failed" }); continue; }
    if (!((upd ?? []) as unknown[]).length) { results.push({ receiptId: id, paid: false, error: "already_paid" }); continue; }
    await writeReceiptAudit(admin, id, fin.userId, "reimbursed", { reimbursement_reference: reference, reimbursed_at: paidAt, batch: true });
    results.push({ receiptId: id, paid: true });
  }
  const paid = results.filter((x) => x.paid);
  const totalPaidCents = paid.reduce((s, x) => s + Number(byId.get(x.receiptId)?.amount_cents ?? 0), 0);
  return NextResponse.json({ results, paidCount: paid.length, totalPaidCents, reference, paidAt });
}
