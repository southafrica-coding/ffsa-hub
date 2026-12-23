// Base / Department receipts API helpers. Schema from Hub Data migration 525
// (not yet on this branch):
//   department_receipts(id, department_id, submitted_by, amount_cents, merchant,
//     receipt_date, storage_path, category, status submitted|approved|synced_xero|rejected, xero_ref)

export const DEPARTMENT_RECEIPT_STATUSES = ["submitted", "approved", "synced_xero", "rejected"] as const;
export type DepartmentReceiptStatus = (typeof DEPARTMENT_RECEIPT_STATUSES)[number];

export interface DepartmentReceiptRow {
  id: string;
  department_id: string;
  submitted_by: string;
  amount_cents: number;
  merchant: string;
  receipt_date: string;
  storage_path: string;
  category: string;
  status: DepartmentReceiptStatus;
  xero_ref: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  decision_note?: string | null;
  xero_synced_at?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface DepartmentReceiptDto {
  id: string;
  departmentId: string;
  submittedBy: string;
  submittedByName: string | null;
  amountCents: number;
  merchant: string;
  receiptDate: string;
  storagePath: string;
  category: string;
  status: DepartmentReceiptStatus;
  xeroRef: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  decisionNote: string | null;
  xeroSyncedAt: string | null;
  createdAt: string | null;
}

export interface CreateReceiptInput {
  amountCents: number;
  merchant: string;
  receiptDate: string;
  storagePath: string;
  category: string;
}

export const RECEIPT_COLUMNS =
  "id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, category, status, xero_ref, reviewed_by, reviewed_at, decision_note, xero_synced_at, created_at";
export const MAX_RECEIPT_AMOUNT_CENTS = 100_000_000; // R1,000,000.00
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isDepartmentReceiptStatus(value: unknown): value is DepartmentReceiptStatus {
  return typeof value === "string" && (DEPARTMENT_RECEIPT_STATUSES as readonly string[]).includes(value);
}

export function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isSafeStoragePath(value: string): boolean {
  if (!value || value.length > 500) return false;
  if (value.startsWith("/") || value.includes("..") || value.includes("\0") || value.includes("://")) return false;
  return /^[a-zA-Z0-9._/@-]+$/.test(value);
}

export function validateCreateReceiptPayload(raw: unknown): { ok: true; data: CreateReceiptInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "Invalid JSON body" };
  const body = raw as Record<string, unknown>;

  const amountCents = Number(body.amountCents ?? body.amount_cents);
  if (!Number.isInteger(amountCents) || amountCents <= 0 || amountCents > MAX_RECEIPT_AMOUNT_CENTS) {
    return { ok: false, error: "amountCents must be a positive integer in cents" };
  }
  const merchant = typeof body.merchant === "string" ? body.merchant.trim() : "";
  if (!merchant || merchant.length > 160) return { ok: false, error: "merchant is required and must be 160 characters or fewer" };
  const receiptDate = String(body.receiptDate ?? body.receipt_date ?? "").trim();
  if (!isValidIsoDate(receiptDate)) return { ok: false, error: "receiptDate must be a valid YYYY-MM-DD date" };
  const storagePath = String(body.storagePath ?? body.storage_path ?? "").trim();
  if (!isSafeStoragePath(storagePath)) return { ok: false, error: "storagePath must be a valid relative storage object path" };
  const category = typeof body.category === "string" ? body.category.trim() : "";
  if (!category || category.length > 64) return { ok: false, error: "category is required and must be 64 characters or fewer" };

  return { ok: true, data: { amountCents, merchant, receiptDate, storagePath, category } };
}

export function mapReceiptRowToDto(row: DepartmentReceiptRow, userNames?: ReadonlyMap<string, string>): DepartmentReceiptDto {
  return {
    id: row.id,
    departmentId: row.department_id,
    submittedBy: row.submitted_by,
    submittedByName: userNames?.get(row.submitted_by) ?? null,
    amountCents: row.amount_cents,
    merchant: row.merchant,
    receiptDate: row.receipt_date,
    storagePath: row.storage_path,
    category: row.category,
    status: row.status,
    xeroRef: row.xero_ref ?? null,
    reviewedBy: row.reviewed_by ?? null,
    reviewedAt: row.reviewed_at ?? null,
    decisionNote: row.decision_note ?? null,
    xeroSyncedAt: row.xero_synced_at ?? null,
    createdAt: row.created_at ?? null,
  };
}

export function summarizeReceipts(rows: readonly DepartmentReceiptRow[]) {
  const byStatus: Record<DepartmentReceiptStatus, number> = { submitted: 0, approved: 0, synced_xero: 0, rejected: 0 };
  let totalAmountCents = 0;
  for (const row of rows) {
    totalAmountCents += row.amount_cents;
    if (row.status in byStatus) byStatus[row.status] += 1;
  }
  return { totalCount: rows.length, totalAmountCents, byStatus };
}

export function isMissingTableError(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === "42P01" || code === "PGRST205";
}

export interface XeroDraftHookResult {
  attempted: boolean;
  synced: boolean;
  skipped?: string;
  xeroRef: string | null;
  error?: string;
}

export type XeroDraftCreator = (args: {
  receipt: DepartmentReceiptRow;
  departmentSlug: string;
  departmentName: string;
  note: string | null;
}) => Promise<{ ok: true; xeroRef: string } | { ok: false; error: string }>;

/**
 * Optional Xero draft hook. Never pushes to Xero unless ALL hold:
 * the approver passed syncToXero: true, DEPARTMENT_RECEIPTS_XERO_DRAFT_ENABLED === "true",
 * and a creator is wired in. No creator is wired in this PR, so it always skips.
 */
export async function maybeCreateXeroReceiptDraft(args: {
  receipt: DepartmentReceiptRow;
  departmentSlug: string;
  departmentName: string;
  syncToXero: boolean;
  note: string | null;
  env?: Readonly<Record<string, string | undefined>>;
  creator?: XeroDraftCreator;
}): Promise<XeroDraftHookResult> {
  if (!args.syncToXero) return { attempted: false, synced: false, skipped: "not_requested", xeroRef: null };
  const env = args.env ?? process.env;
  if (env.DEPARTMENT_RECEIPTS_XERO_DRAFT_ENABLED !== "true") {
    return { attempted: false, synced: false, skipped: "feature_disabled", xeroRef: null };
  }
  if (!args.creator) return { attempted: false, synced: false, skipped: "xero_not_configured", xeroRef: null };
  try {
    const res = await args.creator({ receipt: args.receipt, departmentSlug: args.departmentSlug, departmentName: args.departmentName, note: args.note });
    if (!res.ok) return { attempted: true, synced: false, xeroRef: null, error: res.error };
    return { attempted: true, synced: true, xeroRef: res.xeroRef };
  } catch (err) {
    return { attempted: true, synced: false, xeroRef: null, error: err instanceof Error ? err.message : "xero_error" };
  }
}
