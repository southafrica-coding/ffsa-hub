import {
  isPaymentMethod,
  isUuid,
  optionalText,
  optionalUuid,
  pick,
  SHA256_RE,
  type PaymentMethod,
} from "@/lib/departments/receipts-545";

export interface ReceiptExtrasInput {
  budgetLineId?: string | null;
  paymentMethod?: PaymentMethod;
  paymentCardId?: string | null;
  purchaseKind?: string | null;
  reimbursementOwedToUserId?: string | null;
  fileSha256?: string | null;
  ocr?: unknown;
  notes?: string | null;
  status?: "submitted" | "needs_info";
  splits?: SplitInput[];
}

export interface SplitInput {
  departmentId: string | null;
  budgetLineId: string | null;
  description: string | null;
  amountCents: number;
  xeroAccountCode: string | null;
  xeroTrackingOption: string | null;
}

type Parsed<T> = { ok: true; data: T } | { ok: false; error: string };

export function parseSplits(raw: unknown, receiptAmountCents: number, defaultDepartmentId: string | null): Parsed<SplitInput[]> {
  if (!Array.isArray(raw)) return { ok: false, error: "splits must be an array" };
  if (raw.length === 1) return { ok: false, error: "splits must have at least two rows (or be empty to clear splits)" };
  if (raw.length > 50) return { ok: false, error: "splits can have at most 50 rows" };
  const out: SplitInput[] = [];
  let sum = 0;
  for (const [i, item] of raw.entries()) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false, error: `splits[${i}] must be an object` };
    const s = item as Record<string, unknown>;
    const amount = Number(pick(s, "amountCents", "amount_cents"));
    if (!Number.isInteger(amount) || amount <= 0) return { ok: false, error: `splits[${i}].amountCents must be a positive integer` };
    const dept = optionalUuid(pick(s, "departmentId", "department_id"));
    if (!dept.ok) return { ok: false, error: `splits[${i}].departmentId must be a uuid` };
    const departmentId = dept.value ?? defaultDepartmentId;
    if (!departmentId) return { ok: false, error: `splits[${i}].departmentId is required` };
    const line = optionalUuid(pick(s, "budgetLineId", "budget_line_id"));
    if (!line.ok) return { ok: false, error: `splits[${i}].budgetLineId must be a uuid` };
    const desc = optionalText(s.description, 500);
    if (!desc.ok) return { ok: false, error: `splits[${i}].description must be 500 characters or fewer` };
    const code = optionalText(pick(s, "xeroAccountCode", "xero_account_code"), 50);
    if (!code.ok) return { ok: false, error: `splits[${i}].xeroAccountCode must be 50 characters or fewer` };
    const tracking = optionalText(pick(s, "xeroTrackingOption", "xero_tracking_option"), 200);
    if (!tracking.ok) return { ok: false, error: `splits[${i}].xeroTrackingOption must be 200 characters or fewer` };
    sum += amount;
    out.push({ departmentId, budgetLineId: line.value, description: desc.value, amountCents: amount, xeroAccountCode: code.value, xeroTrackingOption: tracking.value });
  }
  if (out.length > 0 && sum !== receiptAmountCents) {
    return { ok: false, error: `Split amounts (${sum}) must add up to the receipt amount (${receiptAmountCents})` };
  }
  return { ok: true, data: out };
}

/** 545 fields on POST /receipts. All optional, so #903 clients keep working. */
export function parseReceiptExtras(body: Record<string, unknown>, amountCents: number, departmentId: string): Parsed<ReceiptExtrasInput> {
  const out: ReceiptExtrasInput = {};
  const bl = pick(body, "budgetLineId", "budget_line_id");
  if (bl !== undefined) {
    const v = optionalUuid(bl);
    if (!v.ok) return { ok: false, error: "budgetLineId must be a uuid or null" };
    out.budgetLineId = v.value;
  }
  const pm = pick(body, "paymentMethod", "payment_method");
  if (pm !== undefined && pm !== null) {
    if (!isPaymentMethod(pm)) return { ok: false, error: "paymentMethod must be base_card, cash, or personal_reimbursement" };
    out.paymentMethod = pm;
  }
  const pc = pick(body, "paymentCardId", "payment_card_id");
  if (pc !== undefined) {
    const v = optionalUuid(pc);
    if (!v.ok) return { ok: false, error: "paymentCardId must be a uuid or null" };
    out.paymentCardId = v.value;
  }
  const pk = pick(body, "purchaseKind", "purchase_kind");
  if (pk !== undefined) {
    const v = optionalText(pk, 64);
    if (!v.ok) return { ok: false, error: "purchaseKind must be 64 characters or fewer" };
    out.purchaseKind = v.value;
  }
  const owed = pick(body, "reimbursementOwedToUserId", "reimbursement_owed_to_user_id");
  if (owed !== undefined) {
    const v = optionalUuid(owed);
    if (!v.ok) return { ok: false, error: "reimbursementOwedToUserId must be a uuid or null" };
    out.reimbursementOwedToUserId = v.value;
  }
  const sha = pick(body, "fileSha256", "file_sha256");
  if (sha !== undefined && sha !== null && sha !== "") {
    if (typeof sha !== "string" || !SHA256_RE.test(sha)) return { ok: false, error: "fileSha256 must be a lowercase hex SHA-256" };
    out.fileSha256 = sha;
  }
  const ocr = pick(body, "ocr", "ocrExtractedJson");
  if (ocr !== undefined) {
    if (ocr !== null && (typeof ocr !== "object" || Array.isArray(ocr))) return { ok: false, error: "ocr must be an object or null" };
    if (ocr && JSON.stringify(ocr).length > 20_000) return { ok: false, error: "ocr is too large" };
    out.ocr = ocr;
  }
  if (body.notes !== undefined) {
    const v = optionalText(body.notes, 2000);
    if (!v.ok) return { ok: false, error: "notes must be 2000 characters or fewer" };
    out.notes = v.value;
  }
  if (body.status !== undefined) {
    if (body.status !== "submitted" && body.status !== "needs_info") return { ok: false, error: "status must be submitted or needs_info" };
    out.status = body.status;
  }
  const method = out.paymentMethod ?? "base_card";
  if (out.paymentCardId && method !== "base_card") return { ok: false, error: "paymentCardId is only allowed when paymentMethod is base_card" };
  if (out.reimbursementOwedToUserId && method !== "personal_reimbursement") {
    return { ok: false, error: "reimbursementOwedToUserId is only allowed when paymentMethod is personal_reimbursement" };
  }
  if (body.splits !== undefined && body.splits !== null) {
    const s = parseSplits(body.splits, amountCents, departmentId);
    if (!s.ok) return s;
    out.splits = s.data;
  }
  return { ok: true, data: out };
}

export function hasExtras(body: Record<string, unknown>): boolean {
  return [
    "budgetLineId", "budget_line_id", "paymentMethod", "payment_method", "paymentCardId", "payment_card_id", "purchaseKind", "purchase_kind",
    "reimbursementOwedToUserId", "reimbursement_owed_to_user_id", "fileSha256", "file_sha256", "ocr", "ocrExtractedJson", "splits", "status",
  ].some((k) => body[k] !== undefined);
}

export const isUuidValue = isUuid;
