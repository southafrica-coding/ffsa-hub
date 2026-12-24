import { NextResponse } from "next/server";
import { badRequest, notFound, readJson } from "@/lib/departments/http";
import { isOpened, openDepartment } from "@/lib/departments/internal/open";
import {
  MAX_RECEIPT_AMOUNT_CENTS_545,
  RECEIPT_COLUMNS_545,
  isIsoDate,
  isMissingSchemaError,
  isPaymentMethod,
  loadSplits,
  loadUserNames,
  optionalText,
  optionalUuid,
  pick,
  receiptToDto545,
  unconfirmedPlaceholderFields,
  withDetailsConfirmed,
  writeReceiptAudit,
  NOT_SET_UP,
  type ReceiptRow545,
  safeDuplicate,
} from "@/lib/departments/receipts-545";
import { UUID_RE } from "../_lib";
import { findPotentialDuplicate } from "@/lib/departments/receipt-files";
import { suggestXeroMapping } from "@/lib/departments/receipt-xero-mapping-data";
import { isFinanceOpen, openFinance } from "@/lib/finance/receipts-access";

export const dynamic = "force-dynamic";

function dbError(error: unknown) {
  if (isMissingSchemaError(error)) return NextResponse.json({ error: NOT_SET_UP }, { status: 503 });
  const code = (error as { code?: string } | null)?.code;
  if (code === "23514") return badRequest("The change conflicts with a receipt rule (check the budget line, card and payment details)");
  return NextResponse.json({ error: "Something went wrong" }, { status: 500 });
}

/**
 * PATCH /api/departments/[slug]/receipts/[id]
 * Edit a receipt that finance sent back (status needs_info), and optionally resubmit it.
 * Allowed: the submitter while the receipt is needs_info (545 "submitter needs_info update" policy),
 * or finance staff (dept_is_finance_staff) while it is needs_info or submitted.
 * Body: { amountCents?, merchant?, receiptDate?, budgetLineId?, paymentMethod?, paymentCardId?, purchaseKind?,
 *         reimbursementOwedToUserId?, notes?, status?: "submitted" }
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const opened = await openDepartment(slug, "any");
  if (!isOpened(opened)) return opened.response;
  if (!UUID_RE.test(id)) return notFound("Receipt not found");

  const { data: existing, error: loadErr } = await opened.admin
    .from("department_receipts").select(RECEIPT_COLUMNS_545).eq("id", id).eq("department_id", opened.department.id).maybeSingle();
  if (loadErr) return dbError(loadErr);
  if (!existing) return notFound("Receipt not found");
  const receipt = existing as ReceiptRow545;

  const isSubmitter = receipt.submitted_by === opened.userId;
  let isFinance = false;
  if (!(isSubmitter && receipt.status === "needs_info")) {
    const fin = await openFinance("staff");
    isFinance = isFinanceOpen(fin) && fin.isFinanceStaff;
  }
  if (!(isSubmitter && receipt.status === "needs_info") && !isFinance) {
    if (isSubmitter) return NextResponse.json({ error: "You can only edit your receipt while it needs info" }, { status: 403 });
    return NextResponse.json({ error: "Only the submitter or finance can edit this receipt" }, { status: 403 });
  }
  if (isFinance && receipt.status !== "needs_info" && receipt.status !== "submitted") {
    return NextResponse.json({ error: "Only receipts that need info or are submitted can be edited here" }, { status: 409 });
  }

  const parsed = await readJson(request);
  if (!parsed.ok || !parsed.value || typeof parsed.value !== "object") return badRequest("Invalid JSON body");
  const b = parsed.value as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  let detailsTouched = false;
  let mappingInputsChanged = false;

  const amt = pick<unknown>(b, "amountCents", "amount_cents");
  if (amt !== undefined) {
    const n = Number(amt);
    if (!Number.isInteger(n) || n <= 0 || n > MAX_RECEIPT_AMOUNT_CENTS_545) return badRequest("amountCents must be a positive integer in cents");
    patch.amount_cents = n;
    detailsTouched = true;
    mappingInputsChanged = true;
  }
  if (b.merchant !== undefined) {
    const m = typeof b.merchant === "string" ? b.merchant.trim() : "";
    if (!m || m.length > 160) return badRequest("merchant is required and must be 160 characters or fewer");
    patch.merchant = m;
    detailsTouched = true;
    mappingInputsChanged = true;
  }
  const rd = pick<unknown>(b, "receiptDate", "receipt_date");
  if (rd !== undefined) {
    if (!isIsoDate(rd)) return badRequest("receiptDate must be a valid YYYY-MM-DD date");
    patch.receipt_date = rd;
    detailsTouched = true;
  }
  const bl = pick(b, "budgetLineId", "budget_line_id");
  if (bl !== undefined) {
    const v = optionalUuid(bl);
    if (!v.ok) return badRequest("budgetLineId must be a uuid or null");
    if (v.value) {
      const { data: line, error } = await opened.admin.from("department_budget_lines").select("id, department_id").eq("id", v.value).maybeSingle();
      if (error) return dbError(error);
      if (!line || line.department_id !== receipt.department_id) return badRequest("budgetLineId must be a budget line of this department");
    }
    patch.budget_line_id = v.value;
    mappingInputsChanged = true;
  }
  const pm = pick(b, "paymentMethod", "payment_method");
  let method = receipt.payment_method;
  if (pm !== undefined) {
    if (!isPaymentMethod(pm)) return badRequest("paymentMethod must be base_card, cash, or personal_reimbursement");
    if (receipt.reimbursement_status === "paid" && pm !== "personal_reimbursement") return badRequest("A paid reimbursement cannot change payment method");
    method = pm;
    patch.payment_method = pm;
    if (pm !== "base_card") patch.payment_card_id = null;
    patch.reimbursement_owed_to_user_id = pm === "personal_reimbursement" ? receipt.reimbursement_owed_to_user_id ?? receipt.submitted_by : null;
  }
  const pc = pick(b, "paymentCardId", "payment_card_id");
  if (pc !== undefined) {
    const v = optionalUuid(pc);
    if (!v.ok) return badRequest("paymentCardId must be a uuid or null");
    if (v.value) {
      if (method !== "base_card") return badRequest("paymentCardId is only allowed when paymentMethod is base_card");
      const { data: card, error } = await opened.admin.from("base_payment_cards").select("id, is_active").eq("id", v.value).maybeSingle();
      if (error) return dbError(error);
      if (!card || card.is_active === false) return badRequest("paymentCardId must be an active base card");
    }
    patch.payment_card_id = v.value;
  }
  const pk = pick(b, "purchaseKind", "purchase_kind");
  if (pk !== undefined) {
    const v = optionalText(pk, 64);
    if (!v.ok) return badRequest("purchaseKind must be 64 characters or fewer");
    patch.purchase_kind = v.value;
    mappingInputsChanged = true;
  }
  const owed = pick(b, "reimbursementOwedToUserId", "reimbursement_owed_to_user_id");
  if (owed !== undefined) {
    const v = optionalUuid(owed);
    if (!v.ok) return badRequest("reimbursementOwedToUserId must be a uuid or null");
    if (v.value && method !== "personal_reimbursement") return badRequest("reimbursementOwedToUserId is only allowed when paymentMethod is personal_reimbursement");
    patch.reimbursement_owed_to_user_id = v.value;
  }
  if (b.notes !== undefined) {
    const v = optionalText(b.notes, 2000);
    if (!v.ok) return badRequest("notes must be 2000 characters or fewer");
    patch.notes = v.value;
  }
  let resubmit = false;
  if (b.status !== undefined) {
    if (b.status !== "submitted") return badRequest('status may only be "submitted"');
    if (receipt.status !== "needs_info") return NextResponse.json({ error: "Only a receipt that needs info can be resubmitted" }, { status: 409 });
    resubmit = true;
  }
  if (Object.keys(patch).length === 0 && !resubmit) return badRequest("Nothing to update");

  const next = {
    merchant: (patch.merchant as string | undefined) ?? receipt.merchant,
    amount_cents: (patch.amount_cents as number | undefined) ?? Number(receipt.amount_cents),
    ocr_status: receipt.ocr_status,
    ocr_extracted_json: detailsTouched ? withDetailsConfirmed(receipt.ocr_extracted_json) : receipt.ocr_extracted_json,
  };
  if (detailsTouched) patch.ocr_extracted_json = next.ocr_extracted_json;
  if (resubmit) {
    const missing = unconfirmedPlaceholderFields(next);
    if (missing.length) {
      return NextResponse.json(
        { error: "Fill in the receipt details before submitting: " + missing.join(", "), unconfirmedFields: missing },
        { status: 400 }
      );
    }
    patch.status = "submitted";
  }

  // Amount change must keep existing splits balanced.
  if (patch.amount_cents !== undefined && patch.amount_cents !== Number(receipt.amount_cents)) {
    const splits = (await loadSplits(opened.admin, [id])).splits.get(id) ?? [];
    const sum = splits.reduce((t, x) => t + Number(x.amount_cents), 0);
    if (splits.length && sum !== patch.amount_cents) return badRequest("Split amounts (" + sum + ") must add up to the new receipt amount (" + patch.amount_cents + ")");
  }

  // Re-run auto-mapping unless finance coded it manually.
  const merged = { ...receipt, ...patch } as ReceiptRow545;
  if (mappingInputsChanged && receipt.xero_mapping_source !== "manual") {
    const sug = await suggestXeroMapping(opened.admin, {
      departmentId: receipt.department_id,
      departmentName: opened.department.name,
      budgetLineId: merged.budget_line_id,
      purchaseKind: merged.purchase_kind,
      vendor: merged.merchant,
      category: merged.category,
      paymentCardId: merged.payment_method === "base_card" ? merged.payment_card_id : null,
    });
    if (sug.mapping) {
      patch.xero_account_code = sug.mapping.xeroAccountCode;
      patch.xero_tracking_category = sug.mapping.xeroTrackingCategory;
      patch.xero_tracking_option = sug.mapping.xeroTrackingOption;
      patch.xero_tax_type = sug.mapping.xeroTaxType;
      patch.xero_mapping_source = sug.mapping.storedMappingSource;
    }
  }

  // Re-run duplicate check when merchant / amount / date change (finance-dismissed flags stay dismissed).
  let dupReason: string | null = null;
  if (detailsTouched && !receipt.is_duplicate_dismissed) {
    const dup = await safeDuplicate(() => findPotentialDuplicate(opened.admin, {
      fileSha256: receipt.file_sha256,
      merchant: merged.merchant,
      amountCents: Number(merged.amount_cents),
      receiptDate: merged.receipt_date,
      excludeId: id,
    }));
    if (!dup.error) {
      patch.potential_duplicate_of_id = dup.match?.id ?? null;
      dupReason = dup.match?.reason ?? null;
    }
  }

  const { data: upd, error: upErr } = await opened.admin
    .from("department_receipts")
    .update(patch)
    .eq("id", id)
    .eq("department_id", opened.department.id)
    .eq("status", receipt.status)
    .select(RECEIPT_COLUMNS_545);
  if (upErr) return dbError(upErr);
  const updated = ((upd ?? []) as ReceiptRow545[])[0];
  if (!updated) return NextResponse.json({ error: "Receipt changed while you were editing it" }, { status: 409 });

  await writeReceiptAudit(opened.admin, id, opened.userId, resubmit ? "resubmitted" : "updated", {
    fields: Object.keys(patch),
    by: isSubmitter ? "submitter" : "finance",
    amount_cents: { from: receipt.amount_cents, to: updated.amount_cents },
    merchant: { from: receipt.merchant, to: updated.merchant },
    receipt_date: { from: receipt.receipt_date, to: updated.receipt_date },
  });

  const [names, splits] = await Promise.all([loadUserNames(opened.admin, [updated.submitted_by]), loadSplits(opened.admin, [id])]);
  return NextResponse.json({
    receipt: receiptToDto545(updated, names, splits.splits.get(id) ?? []),
    potentialDuplicate: updated.potential_duplicate_of_id ? { receiptId: updated.potential_duplicate_of_id, reason: dupReason } : null,
    unconfirmedFields: unconfirmedPlaceholderFields(updated),
  });
}
