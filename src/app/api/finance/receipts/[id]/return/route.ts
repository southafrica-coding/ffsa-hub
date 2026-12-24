import { createAdminClient } from "@/lib/supabase/admin";
import { NextResponse } from "next/server";
import { badRequest, readJson } from "@/lib/departments/http";
import {
  RECEIPT_COLUMNS_545,
  isMissingSchemaError,
  isUuid,
  loadSplits,
  loadUserNames,
  receiptToDto545,
  writeReceiptAudit,
  type Db,
  type ReceiptRow545,
} from "@/lib/departments/receipts-545";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";
import { financeDbError } from "../../_lib";

export const dynamic = "force-dynamic";

/**
 * POST /api/finance/receipts/[id]/return — finance staff sends a submitted receipt back
 * ({ action: "needs_info", reason }) or rejects it ({ action: "reject", reason }).
 * Auth: openFinance("write") = dept_is_finance_staff(). ("staff" in receipts-access only checks an active account.)
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const fin = await openFinance("write");
  if (!isFinanceOpen(fin)) return fin.response;
  if (!isUuid(id)) return badRequest("Invalid receipt id");

  const parsed = await readJson(request);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== "object") return badRequest("Invalid JSON body");
  const b = parsed.value as Record<string, unknown>;
  if (b.action !== "needs_info" && b.action !== "reject") return badRequest('action must be "needs_info" or "reject"');
  const action = b.action;
  const reason = typeof b.reason === "string" ? b.reason.trim() : "";
  if (!reason) return badRequest("reason is required");
  if (reason.length > 500) return badRequest("reason must be 500 characters or fewer");

  const admin = createAdminClient() as Db;
  const { data: existing, error: loadErr } = await admin.from("department_receipts").select(RECEIPT_COLUMNS_545).eq("id", id).maybeSingle();
  if (loadErr) return financeDbError(loadErr);
  if (!existing) return NextResponse.json({ error: "Receipt not found" }, { status: 404 });
  const receipt = existing as ReceiptRow545;

  // 545 department_receipts_review_guard(): a submitter cannot move their own receipt to
  // needs_info / rejected. The service-role client bypasses the trigger, so enforce it here.
  if (receipt.submitted_by === fin.userId) {
    return NextResponse.json({ error: "You cannot return or reject a receipt you submitted" }, { status: 403 });
  }
  if (receipt.status !== "submitted") {
    return NextResponse.json({ error: "Only submitted receipts can be returned or rejected (this one is " + receipt.status + ")" }, { status: 409 });
  }

  const nextStatus = action === "needs_info" ? "needs_info" : "rejected";
  const { data: upd, error: upErr } = await admin
    .from("department_receipts")
    .update({ status: nextStatus, decision_note: reason, reviewed_by: fin.userId, reviewed_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "submitted")
    .select(RECEIPT_COLUMNS_545);
  if (upErr) {
    if (isMissingSchemaError(upErr)) return financeDbError(upErr);
    if ((upErr as { code?: string }).code === "42501") return NextResponse.json({ error: "This receipt cannot be returned or rejected" }, { status: 409 });
    return financeDbError(upErr);
  }
  const updated = ((upd ?? []) as ReceiptRow545[])[0];
  if (!updated) return NextResponse.json({ error: "Receipt changed while you were reviewing it" }, { status: 409 });

  // Allowed audit actions (545 CHECK): 'needs_info_requested' | 'rejected'.
  await writeReceiptAudit(admin, id, fin.userId, action === "needs_info" ? "needs_info_requested" : "rejected", {
    via: "finance_return",
    action,
    reason,
    status: { from: "submitted", to: nextStatus },
  });

  const [names, splits] = await Promise.all([loadUserNames(admin, [updated.submitted_by, updated.reviewed_by]), loadSplits(admin, [id])]);
  return NextResponse.json({ receipt: receiptToDto545(updated, names, splits.splits.get(id) ?? []), action, reason });
}
