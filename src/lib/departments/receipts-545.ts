// Shared helpers for migration 545 (Base Receipts, #receipts Slack, Ministry
// Budgets, Xero auto-mapping). Column names follow Hub Data's
// 545_base_receipts_budgets_xero.sql verbatim.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = any;

export const RECEIPTS_BUCKET = "department-receipts";
export const MAX_RECEIPT_FILE_BYTES = 20 * 1024 * 1024; // 545 bucket file_size_limit 20971520
export const RECEIPTS_SLACK_CHANNEL_ID = "C08EPVA4T0A";

export const RECEIPT_STATUSES_545 = ["needs_info", "submitted", "approved", "synced_xero", "rejected"] as const;
export type ReceiptStatus545 = (typeof RECEIPT_STATUSES_545)[number];

export const PAYMENT_METHODS = ["base_card", "cash", "personal_reimbursement"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const MAPPING_SOURCES = ["auto", "manual", "budget_line"] as const;
export type MappingSource = (typeof MAPPING_SOURCES)[number];

export const OCR_STATUSES = ["pending", "done", "failed", "skipped"] as const;
export type OcrStatus = (typeof OCR_STATUSES)[number];

export const REIMBURSEMENT_STATUSES = ["not_applicable", "owed", "paid"] as const;
export type ReimbursementStatus = (typeof REIMBURSEMENT_STATUSES)[number];

export const BUDGET_PERIOD_TYPES = ["annual", "quarterly", "monthly", "event"] as const;
export const BUDGET_STATUSES = ["draft", "active", "closed"] as const;

export const MAX_RECEIPT_AMOUNT_CENTS_545 = 100_000_000; // R1,000,000.00, same as #903
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SHA256_RE = /^[0-9a-f]{64}$/;

/** Full department_receipts column list after 545 (537 columns + 545 additions). */
export const RECEIPT_COLUMNS_545 =
  "id, department_id, budget_link_id, submitted_by, amount_cents, currency, merchant, receipt_date, storage_path, category, notes, status, " +
  "reviewed_by, reviewed_at, decision_note, xero_ref, xero_synced_at, created_at, updated_at, " +
  "budget_line_id, payment_method, payment_card_id, reimbursement_owed_to_user_id, purchase_kind, source_channel, " +
  "slack_channel_id, slack_message_ts, slack_thread_ts, slack_file_id, slack_user_id, " +
  "xero_account_code, xero_tracking_category, xero_tracking_option, xero_mapping_source, xero_tax_type, " +
  "ocr_extracted_json, ocr_status, file_sha256, potential_duplicate_of_id, is_duplicate_dismissed, " +
  "reimbursement_status, reimbursed_at, reimbursed_by, reimbursement_reference";

export interface ReceiptRow545 {
  id: string;
  department_id: string;
  budget_link_id: string | null;
  submitted_by: string;
  amount_cents: number;
  currency: string;
  merchant: string;
  receipt_date: string;
  storage_path: string;
  category: string;
  notes: string | null;
  status: ReceiptStatus545;
  reviewed_by: string | null;
  reviewed_at: string | null;
  decision_note: string | null;
  xero_ref: string | null;
  xero_synced_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  budget_line_id: string | null;
  payment_method: PaymentMethod;
  payment_card_id: string | null;
  reimbursement_owed_to_user_id: string | null;
  purchase_kind: string | null;
  source_channel: "hub" | "slack";
  slack_channel_id: string | null;
  slack_message_ts: string | null;
  slack_thread_ts: string | null;
  slack_file_id: string | null;
  slack_user_id: string | null;
  xero_account_code: string | null;
  xero_tracking_category: string | null;
  xero_tracking_option: string | null;
  xero_mapping_source: MappingSource | null;
  xero_tax_type: string | null;
  ocr_extracted_json: unknown;
  ocr_status: OcrStatus;
  file_sha256: string | null;
  potential_duplicate_of_id: string | null;
  is_duplicate_dismissed: boolean;
  reimbursement_status: ReimbursementStatus;
  reimbursed_at: string | null;
  reimbursed_by: string | null;
  reimbursement_reference: string | null;
}

export interface SplitRow {
  id: string;
  receipt_id: string;
  department_id: string;
  budget_line_id: string | null;
  description: string | null;
  amount_cents: number;
  xero_account_code: string | null;
  xero_tracking_option: string | null;
  sort_order: number;
}

export const SPLIT_COLUMNS =
  "id, receipt_id, department_id, budget_line_id, description, amount_cents, xero_account_code, xero_tracking_option, sort_order";

export function splitToDto(s: SplitRow) {
  return {
    id: s.id,
    receiptId: s.receipt_id,
    departmentId: s.department_id,
    budgetLineId: s.budget_line_id ?? null,
    description: s.description ?? null,
    amountCents: Number(s.amount_cents),
    xeroAccountCode: s.xero_account_code ?? null,
    xeroTrackingOption: s.xero_tracking_option ?? null,
    sortOrder: s.sort_order ?? 0,
  };
}

export function receiptToDto545(r: ReceiptRow545, names?: ReadonlyMap<string, string>, splits?: readonly SplitRow[]) {
  return {
    id: r.id,
    departmentId: r.department_id,
    budgetLinkId: r.budget_link_id ?? null,
    submittedBy: r.submitted_by,
    submittedByName: names?.get(r.submitted_by) ?? null,
    amountCents: Number(r.amount_cents),
    currency: r.currency,
    merchant: r.merchant,
    receiptDate: r.receipt_date,
    storagePath: r.storage_path,
    category: r.category,
    notes: r.notes ?? null,
    status: r.status,
    reviewedBy: r.reviewed_by ?? null,
    reviewedAt: r.reviewed_at ?? null,
    decisionNote: r.decision_note ?? null,
    xeroRef: r.xero_ref ?? null,
    xeroSyncedAt: r.xero_synced_at ?? null,
    createdAt: r.created_at ?? null,
    updatedAt: r.updated_at ?? null,
    budgetLineId: r.budget_line_id ?? null,
    paymentMethod: r.payment_method ?? "base_card",
    paymentCardId: r.payment_card_id ?? null,
    reimbursementOwedToUserId: r.reimbursement_owed_to_user_id ?? null,
    purchaseKind: r.purchase_kind ?? null,
    sourceChannel: r.source_channel ?? "hub",
    slack:
      r.source_channel === "slack"
        ? { channelId: r.slack_channel_id, messageTs: r.slack_message_ts, threadTs: r.slack_thread_ts, fileId: r.slack_file_id, userId: r.slack_user_id }
        : null,
    xeroAccountCode: r.xero_account_code ?? null,
    xeroTrackingCategory: r.xero_tracking_category ?? null,
    xeroTrackingOption: r.xero_tracking_option ?? null,
    xeroMappingSource: r.xero_mapping_source ?? null,
    xeroTaxType: r.xero_tax_type ?? null,
    ocr: r.ocr_extracted_json ?? null,
    ocrStatus: r.ocr_status ?? "pending",
    fileSha256: r.file_sha256 ?? null,
    potentialDuplicateOfId: r.potential_duplicate_of_id ?? null,
    isDuplicateDismissed: r.is_duplicate_dismissed ?? false,
    reimbursementStatus: r.reimbursement_status ?? "not_applicable",
    reimbursedAt: r.reimbursed_at ?? null,
    reimbursedBy: r.reimbursed_by ?? null,
    reimbursementReference: r.reimbursement_reference ?? null,
    ...(splits ? { splits: splits.map(splitToDto) } : {}),
  };
}

/** Pre-migration fallback: 545 tables/columns/functions/views/bucket not present yet. */
export function isMissingSchemaError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string; error?: string; statusCode?: string | number };
  const code = e.code ?? "";
  if (["42P01", "42703", "42883", "PGRST202", "PGRST204", "PGRST205"].includes(code)) return true;
  const msg = `${e.message ?? ""} ${e.error ?? ""}`.toLowerCase();
  if (msg.includes("bucket not found")) return true;
  return false;
}

export const NOT_SET_UP = "Base receipts and budgets are not set up yet";

export function pick<T = unknown>(body: Record<string, unknown>, camel: string, snake: string): T | undefined {
  if (body[camel] !== undefined) return body[camel] as T;
  if (body[snake] !== undefined) return body[snake] as T;
  return undefined;
}

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

export function optionalUuid(v: unknown): { ok: true; value: string | null } | { ok: false } {
  if (v === undefined || v === null || v === "") return { ok: true, value: null };
  return isUuid(v) ? { ok: true, value: v } : { ok: false };
}

export function optionalText(v: unknown, max: number): { ok: true; value: string | null } | { ok: false } {
  if (v === undefined || v === null) return { ok: true, value: null };
  if (typeof v !== "string") return { ok: false };
  const t = v.trim();
  if (!t) return { ok: true, value: null };
  if (t.length > max) return { ok: false };
  return { ok: true, value: t };
}

export function isPaymentMethod(v: unknown): v is PaymentMethod {
  return typeof v === "string" && (PAYMENT_METHODS as readonly string[]).includes(v);
}

export function isReceiptStatus545(v: unknown): v is ReceiptStatus545 {
  return typeof v === "string" && (RECEIPT_STATUSES_545 as readonly string[]).includes(v);
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export async function loadUserNames(admin: Db, userIds: readonly (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = Array.from(new Set(userIds.filter((x): x is string => !!x)));
  const map = new Map<string, string>();
  if (unique.length === 0) return map;
  const { data } = await admin.from("users").select("id, first_name, last_name, preferred_name, email").in("id", unique);
  for (const row of (data ?? []) as Array<{ id: string; first_name?: string | null; last_name?: string | null; preferred_name?: string | null; email?: string | null }>) {
    const full = `${row.preferred_name?.trim() || row.first_name?.trim() || ""} ${row.last_name?.trim() || ""}`.trim();
    map.set(row.id, full || row.email || "");
  }
  return map;
}

export async function loadSplits(admin: Db, receiptIds: readonly string[]): Promise<{ splits: Map<string, SplitRow[]>; error: unknown }> {
  const map = new Map<string, SplitRow[]>();
  if (receiptIds.length === 0) return { splits: map, error: null };
  let data: unknown;
  let error: unknown;
  try {
    ({ data, error } = await admin.from("department_receipt_splits").select(SPLIT_COLUMNS).in("receipt_id", receiptIds as string[]).order("sort_order", { ascending: true }));
  } catch (err) {
    return { splits: map, error: err };
  }
  if (error) return { splits: map, error };
  for (const s of (data ?? []) as SplitRow[]) {
    const list = map.get(s.receipt_id) ?? [];
    list.push(s);
    map.set(s.receipt_id, list);
  }
  return { splits: map, error: null };
}

/**
 * Append an audit entry attributed to the acting user. 545's own triggers
 * already log inserts, status, coding, payout, duplicate and split changes
 * (with actor NULL for service-role writes), so API entries carry
 * changes_json.via = "api" and the real actor.
 */
export async function writeReceiptAudit(
  admin: Db,
  receiptId: string,
  actorUserId: string | null,
  action:
    | "uploaded" | "updated" | "recoded" | "split_updated" | "needs_info_requested" | "resubmitted"
    | "approved" | "rejected" | "synced_xero" | "reimbursed" | "duplicate_flagged" | "duplicate_dismissed",
  changes: Record<string, unknown>
): Promise<void> {
  const { error } = await admin
    .from("department_receipt_audit_log")
    .insert({ receipt_id: receiptId, actor_user_id: actorUserId, action, changes_json: { via: "api", ...changes } });
  if (error) console.error("[receipts] audit log write failed", error);
}

/** CSV cell: injection-safe (leading = + - @ tab CR get a leading apostrophe) and RFC 4180 quoted. */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let s = typeof value === "string" ? value : typeof value === "object" ? JSON.stringify(value) : String(value);
  // Leading whitespace/newlines/control chars before a formula character are ignored by spreadsheets.
  if (/^[\s\u0000-\u001f]*[=+\-@|]/.test(s) || /^[\t\r]/.test(s)) s = "'" + s;
  if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function toCsv(header: readonly string[], rows: readonly (readonly unknown[])[]): string {
  return [header.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\r\n") + "\r\n";
}

// ── needs_info placeholder rules (PR #910 review M1) ─────────────────────
// Slack intake stores placeholders when OCR reads nothing:
export const PLACEHOLDER_MERCHANT = "Unknown vendor";
/** amount_cents stored when OCR found no total. */
export const PLACEHOLDER_AMOUNT_CENTS = 1;
/** ocr_extracted_json key set once a person confirms or edits amount / merchant / date. */
export const DETAILS_CONFIRMED_KEY = "_detailsConfirmed";

export function detailsConfirmed(ocr: unknown): boolean {
  return !!ocr && typeof ocr === "object" && !Array.isArray(ocr) && (ocr as Record<string, unknown>)[DETAILS_CONFIRMED_KEY] === true;
}

export function withDetailsConfirmed(ocr: unknown): Record<string, unknown> {
  const base = ocr && typeof ocr === "object" && !Array.isArray(ocr) ? (ocr as Record<string, unknown>) : {};
  return { ...base, [DETAILS_CONFIRMED_KEY]: true };
}

/**
 * Fields that still look like unconfirmed OCR placeholders:
 * - merchant is "Unknown vendor" (always blocks until changed);
 * - amount is 1 cent, OCR did not succeed (failed/skipped/pending) and nobody confirmed the details.
 *   A real R0.01 receipt can be confirmed by sending amountCents (even 1) in an edit.
 */
export function unconfirmedPlaceholderFields(r: { merchant: string; amount_cents: number; ocr_status: string; ocr_extracted_json: unknown }): string[] {
  const out: string[] = [];
  if ((r.merchant ?? "").trim().toLowerCase() === PLACEHOLDER_MERCHANT.toLowerCase()) out.push("merchant");
  const ocrOk = r.ocr_status === "done";
  if (Number(r.amount_cents) === PLACEHOLDER_AMOUNT_CENTS && !ocrOk && !detailsConfirmed(r.ocr_extracted_json)) out.push("amountCents");
  return out;
}

/** Duplicate lookup that never throws (e.g. when 545 is partly applied); a failed lookup leaves the flag unchanged. */
export async function safeDuplicate<T>(run: () => Promise<{ match: T | null; error: unknown }>): Promise<{ match: T | null; error: unknown }> {
  try {
    return await run();
  } catch (error) {
    return { match: null, error: error ?? new Error("duplicate lookup failed") };
  }
}
