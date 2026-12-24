/**
 * Client helpers for Base Receipts upload, Ministry Budgets and the Finance
 * Control Center. Mirrors /workspace contract "Base Receipts, #receipts Slack,
 * Ministry Budgets, Xero auto-mapping, Finance Control Center" (migration 545).
 * UI-only: every call goes through the documented HTTP endpoints.
 */

export type ReceiptStatus545 = "needs_info" | "submitted" | "approved" | "synced_xero" | "rejected";
export type PaymentMethod = "base_card" | "cash" | "personal_reimbursement";
export type BudgetPeriodType = "annual" | "quarterly" | "monthly" | "event";
export type BudgetStatus = "draft" | "active" | "closed";
export type FunnelStage = "needs_info" | "submitted" | "flagged" | "approved" | "synced_xero" | "rejected";

export interface ReceiptSplitDto {
  id?: string;
  receiptId?: string;
  departmentId: string | null;
  budgetLineId: string | null;
  description: string | null;
  amountCents: number;
  xeroAccountCode: string | null;
  xeroTrackingOption: string | null;
  sortOrder?: number;
}

export interface ReceiptDto545 {
  id: string;
  departmentId: string;
  budgetLinkId?: string | null;
  submittedBy: string;
  submittedByName: string | null;
  amountCents: number;
  currency: string;
  merchant: string;
  receiptDate: string;
  storagePath: string;
  category: string;
  notes: string | null;
  status: ReceiptStatus545;
  reviewedBy: string | null;
  reviewedAt: string | null;
  decisionNote: string | null;
  xeroRef: string | null;
  xeroSyncedAt: string | null;
  createdAt: string | null;
  updatedAt?: string | null;
  budgetLineId?: string | null;
  paymentMethod?: PaymentMethod | null;
  paymentCardId?: string | null;
  reimbursementOwedToUserId?: string | null;
  purchaseKind?: string | null;
  sourceChannel?: "hub" | "slack";
  xeroAccountCode?: string | null;
  xeroTrackingCategory?: string | null;
  xeroTrackingOption?: string | null;
  xeroMappingSource?: "auto" | "manual" | "budget_line" | null;
  xeroTaxType?: string | null;
  ocrStatus?: "pending" | "done" | "failed" | "skipped";
  potentialDuplicateOfId?: string | null;
  isDuplicateDismissed?: boolean;
  reimbursementStatus?: "not_applicable" | "owed" | "paid";
  splits?: ReceiptSplitDto[];
}

export interface BudgetImpact {
  budgetLineId: string;
  linePlannedCents: number;
  lineApprovedCents: number;
  linePendingCents: number;
  projectedCents: number;
  wouldExceedBudget: boolean;
}

export interface FinanceReceiptDto extends ReceiptDto545 {
  departmentSlug: string;
  departmentName: string;
  reimbursementOwedToName: string | null;
  flagged: boolean;
  budgetImpact: BudgetImpact | null;
}

export interface XeroSuggestion {
  xeroAccountCode: string | null;
  xeroTrackingCategory: string | null;
  xeroTrackingOption: string | null;
  xeroTaxType: string | null;
  mappingSource: "budget_line" | "rule" | "keyword" | "none";
  ruleId: string | null;
}

export interface UploadOcr {
  vendor: string | null;
  date: string | null;
  totalCents: number | null;
  taxCents: number | null;
  currency: string | null;
  lineItems: { description: string; quantity: number | null; amountCents: number | null }[];
  purchaseKind: string | null;
  confidence: number | null;
  isReceipt: boolean | null;
}

export interface UploadResponse {
  storagePath: string;
  fileSha256: string;
  contentType: string;
  sizeBytes: number;
  potentialDuplicateOfId: string | null;
  potentialDuplicateReason: "same_file" | "same_vendor_amount" | null;
  ocr: UploadOcr | null;
  ocrStatus: "pending" | "done" | "failed" | "skipped";
  ocrReason?: string;
  xeroSuggestion: XeroSuggestion | null;
}

export interface DepartmentReceiptsResponse {
  department: { id?: string; slug?: string; name?: string } | unknown;
  canReview: boolean;
  receipts: ReceiptDto545[];
  summary?: { totalCount: number; totalAmountCents: number; byStatus: Record<string, number> };
  schema?: string;
}

export interface BudgetLineDto {
  id: string;
  budgetId: string;
  departmentId: string;
  name: string;
  category: string | null;
  plannedCents: number;
  xeroAccountCode: string | null;
  xeroTrackingOption: string | null;
  sortOrder: number;
  isActive: boolean;
  approvedCents: number;
  pendingCents: number;
  remainingCents: number;
  remainingAfterPendingCents: number;
  receiptCount: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface BudgetTotals {
  plannedCents: number;
  approvedCents: number;
  pendingCents: number;
  remainingCents: number;
  linesPlannedCents: number;
}

export interface BudgetDto {
  id: string;
  departmentId: string;
  name: string;
  fiscalYear: number;
  periodType: BudgetPeriodType;
  status: BudgetStatus;
  totalPlannedCents: number;
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  lines?: BudgetLineDto[];
  totals?: BudgetTotals;
}

export interface UnbudgetedSummary {
  unbudgetedTotalCents: number;
  unbudgetedApprovedCents: number;
  unbudgetedPendingCents: number;
  unbudgetedReceiptCount: number;
}

export interface BudgetsResponse {
  department: unknown;
  canEditBudgets: boolean;
  budgets: (BudgetDto & { lines: BudgetLineDto[]; totals: BudgetTotals })[];
  unbudgeted: UnbudgetedSummary;
}

export interface PaymentCardDto {
  id: string;
  label: string;
  last4: string | null;
  bankName: string | null;
  xeroBankAccountCode: string | null;
  xeroBankAccountId: string | null;
  departmentId: string | null;
  isActive: boolean;
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface XeroAccountDto {
  code: string;
  accountId: string;
  name: string;
  type: string | null;
  status: string | null;
  taxType: string | null;
  description: string | null;
}

export interface XeroTrackingOptionDto {
  id: string;
  trackingCategoryId: string;
  categoryName: string;
  optionId: string;
  optionName: string;
  departmentId: string | null;
}

export interface XeroAccountsResponse {
  region: string;
  accounts: XeroAccountDto[];
  trackingOptions: XeroTrackingOptionDto[];
  lastSyncedAt: string | null;
  canSync: boolean;
}

export interface XeroRuleDto {
  id: string;
  departmentId: string | null;
  purchaseKind: string;
  merchantPattern: string | null;
  xeroAccountCode: string;
  xeroTrackingOption: string | null;
  confidence: number | null;
  updatedBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface FunnelResponse {
  stage: FunnelStage | "all";
  counts: Partial<Record<FunnelStage | "all", { count: number; amountCents: number }>>;
  receipts: FinanceReceiptDto[];
  page: { limit: number; offset: number; total: number };
  truncated: boolean;
  canApprove: boolean;
}

export interface BatchApproveResponse {
  results: {
    receiptId: string;
    status: string | null;
    approved: boolean;
    error?: string;
    xero?: { attempted: boolean; synced: boolean; kind?: string; xeroRef?: string | null; skipped?: string; error?: string };
  }[];
  approvedCount: number;
  syncedCount: number;
  xeroDraftsEnabled: boolean;
}

export interface ReimbursementStaff {
  userId: string;
  name: string | null;
  owedCents: number;
  paidCents: number;
  receiptCount: number;
  receipts: {
    id: string;
    departmentId: string;
    merchant: string;
    receiptDate: string;
    amountCents: number;
    status: string;
    reimbursementStatus: string;
    reimbursedAt: string | null;
    reimbursementReference: string | null;
    submittedBy: string;
  }[];
}

export interface ReimbursementsResponse {
  status: "owed" | "paid" | "all";
  staff: ReimbursementStaff[];
  totalOwedCents: number;
  canMarkPaid: boolean;
}

export interface FinanceSettings {
  autoApproveEnabled: boolean;
  autoApproveLimitCents: number;
  defaultXeroTaxType: string | null;
  requireReceiptImageAboveCents: number | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

/* ── Labels (human, never raw snake_case) ───────────── */

export function receiptStatusLabel(status: string): string {
  switch (status) {
    case "needs_info":
      return "Needs info";
    case "submitted":
      return "Pending review";
    case "approved":
      return "Approved";
    case "synced_xero":
      return "Synced to Xero";
    case "rejected":
      return "Returned";
    default:
      return "Unknown";
  }
}

export function paymentMethodLabel(method: string | null | undefined): string {
  switch (method) {
    case "base_card":
      return "Base bank card";
    case "cash":
      return "Cash";
    case "personal_reimbursement":
      return "My own money (reimbursement)";
    default:
      return "Not chosen yet";
  }
}

export function periodTypeLabel(period: string): string {
  switch (period) {
    case "annual":
      return "Annual";
    case "quarterly":
      return "Quarterly";
    case "monthly":
      return "Monthly";
    case "event":
      return "Event";
    default:
      return "Budget";
  }
}

export function budgetStatusLabel(status: string): string {
  switch (status) {
    case "draft":
      return "Draft";
    case "active":
      return "Active";
    case "closed":
      return "Closed";
    default:
      return "Budget";
  }
}

export const FUNNEL_STAGES: { stage: FunnelStage; label: string }[] = [
  { stage: "needs_info", label: "Needs info" },
  { stage: "submitted", label: "Pending review" },
  { stage: "flagged", label: "Flagged" },
  { stage: "approved", label: "Approved" },
  { stage: "synced_xero", label: "Synced to Xero" },
  { stage: "rejected", label: "Returned" },
];

export const PURCHASE_KIND_SUGGESTIONS = [
  "Equipment",
  "Hospitality",
  "Supplies",
  "Fuel & Travel",
  "Venue",
  "Production",
] as const;

export function formatRand(cents: number | null | undefined): string {
  const value = (typeof cents === "number" && Number.isFinite(cents) ? cents : 0) / 100;
  const sign = value < 0 ? "-" : "";
  const [whole, frac] = Math.abs(value).toFixed(2).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${sign}R${grouped}.${frac}`;
}

export function centsFromRandInput(input: string): number | null {
  const cleaned = input.replace(/\s/g, "").replace(/^R/i, "").replace(",", ".");
  if (!cleaned || !/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100);
}

export function randInputFromCents(cents: number | null | undefined): string {
  if (typeof cents !== "number" || !Number.isFinite(cents)) return "";
  return (cents / 100).toFixed(2);
}

/* ── Friendly errors: never show raw server text ─────── */

export type ErrorContext =
  | "load"
  | "upload"
  | "submit"
  | "budget"
  | "finance"
  | "approve"
  | "coding"
  | "reimburse"
  | "xero"
  | "cards"
  | "rules"
  | "settings"
  | "preview"
  | "return";

export function friendlyError(status: number, context: ErrorContext = "load"): string {
  if (status === 0) return "Couldn't reach the Hub right now. Check your connection and try again.";
  if (status === 401) return "Your session has ended. Sign in again to continue.";
  if (status === 403) {
    if (context === "approve") return "You can't approve a receipt you submitted yourself. Ask another finance team member to approve it.";
    if (context === "upload" || context === "submit") return "You don't have access to add receipts for this department.";
    return "You don't have access to this. Ask the finance team if you need it.";
  }
  if (status === 404) return "We couldn't find that. It may have been removed.";
  if (status === 409) {
    if (context === "xero") return "Xero isn't connected right now. Reconnect Xero from the Finance page, then try again.";
    if (context === "coding") return "This receipt has already been synced to Xero, so its coding can't change.";
    return "This was changed by someone else. Refresh and try again.";
  }
  if (status === 413) return "That file is too big. Please choose a photo or PDF under 20 MB.";
  if (status === 415) return "That file type isn't supported. Please choose a photo (JPG, PNG, HEIC) or a PDF.";
  if (status === 400) {
    if (context === "upload") return "We couldn't read that upload. Please choose the photo or PDF again.";
    if (context === "coding") return "Some of the coding doesn't match this receipt. Check the budget line, card and split amounts.";
    if (context === "submit") return "Please check the receipt details and try again.";
    return "Please check the details and try again.";
  }
  if (status === 502 && context === "xero") return "Xero didn't respond. Please try syncing again in a few minutes.";
  if (status === 503) return "Receipts and budgets aren't switched on yet. Please try again later.";
  return "Something went wrong on our side. Please try again in a moment.";
}

export type ApiResult<T> = { ok: true; data: T; status: number } | { ok: false; status: number; message: string; body?: unknown };

async function request<T>(url: string, init: RequestInit | undefined, context: ErrorContext): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, init);
    let body: unknown = null;
    const text = await res.text();
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    if (!res.ok) return { ok: false, status: res.status, message: friendlyError(res.status, context), body };
    return { ok: true, data: body as T, status: res.status };
  } catch {
    return { ok: false, status: 0, message: friendlyError(0, context) };
  }
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

const enc = encodeURIComponent;

/* ── URLs (verbatim from the contract) ───────────────── */

export const urls = {
  deptReceipts: (slug: string) => `/api/departments/${enc(slug)}/receipts`,
  deptUpload: (slug: string) => `/api/departments/${enc(slug)}/receipts/upload`,
  deptReceipt: (slug: string, id: string) => `/api/departments/${enc(slug)}/receipts/${enc(id)}`,
  deptFileUrl: (slug: string, id: string) => `/api/departments/${enc(slug)}/receipts/${enc(id)}/file-url`,
  financeFileUrl: (id: string) => `/api/finance/receipts/${enc(id)}/file-url`,
  financeReturn: (id: string) => `/api/finance/receipts/${enc(id)}/return`,
  deptDecision: (slug: string, id: string) => `/api/departments/${enc(slug)}/receipts/${enc(id)}/decision`,
  budgets: (slug: string) => `/api/departments/${enc(slug)}/budgets`,
  budget: (slug: string, budgetId: string) => `/api/departments/${enc(slug)}/budgets/${enc(budgetId)}`,
  lines: (slug: string, budgetId: string) => `/api/departments/${enc(slug)}/budgets/${enc(budgetId)}/lines`,
  line: (slug: string, budgetId: string, lineId: string) =>
    `/api/departments/${enc(slug)}/budgets/${enc(budgetId)}/lines/${enc(lineId)}`,
  cards: (includeInactive = false) => `/api/finance/payment-cards${includeInactive ? "?includeInactive=true" : ""}`,
  card: (id: string) => `/api/finance/payment-cards/${enc(id)}`,
  xeroSync: () => "/api/finance/xero/sync-accounts",
  xeroAccounts: () => "/api/finance/xero/accounts",
  xeroRules: (departmentId?: string) => `/api/finance/xero/rules${departmentId ? `?departmentId=${enc(departmentId)}` : ""}`,
  xeroRule: (id: string) => `/api/finance/xero/rules/${enc(id)}`,
  funnel: (stage: FunnelStage | "all") => `/api/finance/receipts/funnel?stage=${enc(stage)}`,
  coding: (id: string) => `/api/finance/receipts/${enc(id)}/coding`,
  batchApprove: () => "/api/finance/receipts/batch-approve",
  settings: () => "/api/finance/receipts/settings",
  reimbursements: (status: "owed" | "paid" | "all" = "owed") => `/api/finance/reimbursements?status=${enc(status)}`,
  markPaid: () => "/api/finance/reimbursements/mark-paid",
  exportCsv: () => "/api/finance/receipts/export.csv",
};

/* ── Department receipts ─────────────────────────────── */

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const ACCEPTED_UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"];

export function checkUploadFile(file: { size: number; type: string; name: string }): string | null {
  if (file.size > MAX_UPLOAD_BYTES) return friendlyError(413, "upload");
  const type = (file.type || "").toLowerCase();
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  const okExt = ["jpg", "jpeg", "png", "webp", "heic", "heif", "pdf"].includes(ext);
  if (type && !ACCEPTED_UPLOAD_TYPES.includes(type) && !okExt) return friendlyError(415, "upload");
  if (!type && !okExt) return friendlyError(415, "upload");
  return null;
}

export function uploadReceiptFile(slug: string, file: File | Blob, fileName?: string) {
  const form = new FormData();
  if (fileName) form.append("file", file, fileName);
  else form.append("file", file);
  return request<UploadResponse>(urls.deptUpload(slug), { method: "POST", body: form }, "upload");
}

export function fetchDepartmentReceipts(slug: string, opts: { status?: ReceiptStatus545; mine?: boolean } = {}) {
  const q = new URLSearchParams();
  if (opts.status) q.set("status", opts.status);
  if (opts.mine) q.set("mine", "true");
  const qs = q.toString();
  return request<DepartmentReceiptsResponse>(`${urls.deptReceipts(slug)}${qs ? `?${qs}` : ""}`, undefined, "load");
}

export interface SubmitReceiptInput {
  amountCents: number;
  merchant: string;
  receiptDate: string;
  storagePath: string;
  category: string;
  budgetLineId?: string | null;
  paymentMethod?: PaymentMethod;
  paymentCardId?: string | null;
  purchaseKind?: string | null;
  fileSha256?: string;
  ocr?: UploadOcr | null;
  notes?: string | null;
  status?: "submitted" | "needs_info";
}

export function submitDepartmentReceipt(slug: string, input: SubmitReceiptInput) {
  return request<{
    receipt: ReceiptDto545;
    potentialDuplicate: { receiptId: string; reason: string } | null;
    xeroSuggestion: XeroSuggestion | null;
  }>(urls.deptReceipts(slug), json("POST", input), "submit");
}

export interface CompleteReceiptInput {
  amountCents?: number;
  merchant?: string;
  receiptDate?: string;
  budgetLineId?: string | null;
  paymentMethod?: PaymentMethod;
  paymentCardId?: string | null;
  purchaseKind?: string | null;
  notes?: string | null;
  /** Resubmit: moves the receipt from needs_info to submitted. */
  status?: "submitted";
  reimbursementOwedToUserId?: string | null;
}

/**
 * PATCH /api/departments/[slug]/receipts/[id] — submitter completes a needs_info receipt.
 * Resubmission is requested with `status: "submitted"` (locked contract, PR #910 v2).
 */
export function completeDepartmentReceipt(slug: string, id: string, input: CompleteReceiptInput) {
  return request<{
    receipt: ReceiptDto545;
    potentialDuplicate: { receiptId: string; reason: string | null } | null;
    unconfirmedFields?: string[];
  }>(urls.deptReceipt(slug, id), json("PATCH", input), "submit");
}

export function decideDepartmentReceipt(
  slug: string,
  id: string,
  input: { decision: "approve" | "reject"; note?: string; syncToXero?: boolean }
) {
  return request<{ receipt: ReceiptDto545 }>(urls.deptDecision(slug, id), json("PATCH", input), "approve");
}

/* ── Budgets ─────────────────────────────────────────── */

export function fetchBudgets(slug: string, opts: { fiscalYear?: number; status?: BudgetStatus } = {}) {
  const q = new URLSearchParams();
  if (opts.fiscalYear) q.set("fiscalYear", String(opts.fiscalYear));
  if (opts.status) q.set("status", opts.status);
  const qs = q.toString();
  return request<BudgetsResponse>(`${urls.budgets(slug)}${qs ? `?${qs}` : ""}`, undefined, "budget");
}

export interface BudgetInput {
  name?: string;
  fiscalYear?: number;
  periodType?: BudgetPeriodType;
  status?: BudgetStatus;
  totalPlannedCents?: number;
}

export const createBudget = (slug: string, input: BudgetInput) =>
  request<{ budget: BudgetDto }>(urls.budgets(slug), json("POST", input), "budget");
export const updateBudget = (slug: string, budgetId: string, input: BudgetInput) =>
  request<{ budget: BudgetDto }>(urls.budget(slug, budgetId), json("PATCH", input), "budget");
export const deleteBudget = (slug: string, budgetId: string) =>
  request<{ success: boolean; deletedId: string }>(urls.budget(slug, budgetId), { method: "DELETE" }, "budget");

export interface LineInput {
  name?: string;
  category?: string | null;
  plannedCents?: number;
  xeroAccountCode?: string | null;
  xeroTrackingOption?: string | null;
  sortOrder?: number;
  isActive?: boolean;
}

export const createLine = (slug: string, budgetId: string, input: LineInput) =>
  request<{ line: BudgetLineDto }>(urls.lines(slug, budgetId), json("POST", input), "budget");
export const updateLine = (slug: string, budgetId: string, lineId: string, input: LineInput) =>
  request<{ line: BudgetLineDto }>(urls.line(slug, budgetId, lineId), json("PATCH", input), "budget");
export const deleteLine = (slug: string, budgetId: string, lineId: string) =>
  request<{ success: boolean; deletedId: string }>(urls.line(slug, budgetId, lineId), { method: "DELETE" }, "budget");

/* ── Cards, Xero caches & rules ──────────────────────── */

export const fetchPaymentCards = (includeInactive = false) =>
  request<{ cards: PaymentCardDto[]; canManage: boolean }>(urls.cards(includeInactive), undefined, "cards");

export interface CardInput {
  label?: string;
  last4?: string | null;
  bankName?: string | null;
  xeroBankAccountCode?: string | null;
  xeroBankAccountId?: string | null;
  departmentId?: string | null;
  isActive?: boolean;
}

export const createPaymentCard = (input: CardInput) =>
  request<{ card: PaymentCardDto }>(urls.cards(), json("POST", input), "cards");
export const updatePaymentCard = (id: string, input: CardInput) =>
  request<{ card: PaymentCardDto }>(urls.card(id), json("PATCH", input), "cards");

export const fetchXeroAccounts = () => request<XeroAccountsResponse>(urls.xeroAccounts(), undefined, "xero");
export const syncXeroAccounts = () =>
  request<{ success: boolean; region: string; accounts: number; trackingOptions: number; syncedAt: string }>(
    urls.xeroSync(),
    { method: "POST" },
    "xero"
  );
export const fetchXeroRules = (departmentId?: string) =>
  request<{ rules: XeroRuleDto[]; canManage: boolean }>(urls.xeroRules(departmentId), undefined, "rules");

export interface RuleInput {
  departmentId?: string | null;
  purchaseKind?: string;
  merchantPattern?: string | null;
  xeroAccountCode?: string;
  xeroTrackingOption?: string | null;
  confidence?: number;
}

export const createXeroRule = (input: RuleInput) =>
  request<{ rule: XeroRuleDto; created: boolean }>(urls.xeroRules(), json("POST", input), "rules");
export const updateXeroRule = (id: string, input: RuleInput) =>
  request<{ rule: XeroRuleDto }>(urls.xeroRule(id), json("PATCH", input), "rules");
export const deleteXeroRule = (id: string) =>
  request<{ success: boolean; deletedId: string }>(urls.xeroRule(id), { method: "DELETE" }, "rules");

/* ── Finance Control Center ──────────────────────────── */

export const fetchFunnel = (stage: FunnelStage | "all") => request<FunnelResponse>(urls.funnel(stage), undefined, "finance");

export interface CodingInput {
  xeroAccountCode?: string | null;
  xeroTrackingCategory?: string | null;
  xeroTrackingOption?: string | null;
  xeroTaxType?: string | null;
  budgetLineId?: string | null;
  paymentCardId?: string | null;
  paymentMethod?: PaymentMethod | null;
  purchaseKind?: string | null;
  dismissDuplicate?: boolean;
  splits?: Omit<ReceiptSplitDto, "id" | "receiptId">[] | null;
  rememberRule?: boolean;
  /** v2: finance can correct the receipt details (409 once synced_xero). */
  amountCents?: number;
  merchant?: string;
  receiptDate?: string;
}

export const saveCoding = (id: string, input: CodingInput) =>
  request<{ receipt: ReceiptDto545; rememberedRule: XeroRuleDto | null }>(urls.coding(id), json("PATCH", input), "coding");

export const batchApprove = (input: { receiptIds: string[]; syncToXero?: boolean; note?: string }) =>
  request<BatchApproveResponse>(urls.batchApprove(), json("POST", input), "approve");

export const fetchReimbursements = (status: "owed" | "paid" | "all" = "owed") =>
  request<ReimbursementsResponse>(urls.reimbursements(status), undefined, "reimburse");

export const markReimbursementsPaid = (input: { receiptIds: string[]; reference: string; paidAt?: string }) =>
  request<{
    results: { receiptId: string; paid: boolean; error?: string }[];
    paidCount: number;
    totalPaidCents: number;
    reference: string;
    paidAt: string;
  }>(urls.markPaid(), json("POST", input), "reimburse");

export const fetchFinanceSettings = () =>
  request<{ settings: FinanceSettings; canEdit: boolean }>(urls.settings(), undefined, "settings");

export const saveFinanceSettings = (input: Partial<Pick<FinanceSettings, "autoApproveEnabled" | "autoApproveLimitCents" | "defaultXeroTaxType" | "requireReceiptImageAboveCents">>) =>
  request<{ settings: FinanceSettings; canEdit: true }>(urls.settings(), json("PATCH", input), "settings");

/* ── Pure view helpers ───────────────────────────────── */

export interface SplitDraft {
  budgetLineId: string | null;
  description: string;
  amountCents: number;
  xeroAccountCode: string | null;
  xeroTrackingOption: string | null;
}

/** Remaining cents to allocate. Splits are valid only when this is 0 and there are at least 2 rows. */
export function splitRemainingCents(totalCents: number, splits: { amountCents: number }[]): number {
  return totalCents - splits.reduce((sum, s) => sum + (Number.isFinite(s.amountCents) ? s.amountCents : 0), 0);
}

export function validateSplits(totalCents: number, splits: { amountCents: number }[]): string | null {
  if (splits.length === 0) return null;
  if (splits.length < 2) return "A split needs at least two parts.";
  if (splits.some((s) => !Number.isInteger(s.amountCents) || s.amountCents <= 0)) return "Each part needs an amount above R0.";
  const remaining = splitRemainingCents(totalCents, splits);
  if (remaining > 0) return `${formatRand(remaining)} still to allocate.`;
  if (remaining < 0) return `The parts add up to ${formatRand(-remaining)} more than the receipt total.`;
  return null;
}

export function budgetImpactCopy(impact: BudgetImpact | null | undefined, amountCents: number, budgetLineId?: string | null): string {
  if (!impact) return budgetLineId ? "Linked to a budget line — no live budget figures available yet." : "Unbudgeted — this receipt isn't linked to a budget line.";
  const used = impact.lineApprovedCents + impact.linePendingCents;
  const after = impact.projectedCents ?? used + amountCents;
  return `${formatRand(used)} / ${formatRand(impact.linePlannedCents)} used → ${formatRand(after)} after this receipt`;
}

export function lineProgress(line: Pick<BudgetLineDto, "plannedCents" | "approvedCents" | "pendingCents">) {
  const planned = Math.max(line.plannedCents, 0);
  const pct = (v: number) => (planned > 0 ? Math.min(100, Math.max(0, (v / planned) * 100)) : v > 0 ? 100 : 0);
  const approvedPct = pct(line.approvedCents);
  const pendingPct = Math.max(0, Math.min(100 - approvedPct, pct(line.pendingCents)));
  return { approvedPct, pendingPct, over: line.approvedCents + line.pendingCents > planned };
}

/** Receipt ids in a selection that belong to the viewer (self-approval guard). */
export function ownReceiptIds(receipts: { id: string; submittedBy: string }[], viewerId: string, selected: string[]): string[] {
  const own = new Set(receipts.filter((r) => r.submittedBy === viewerId).map((r) => r.id));
  return selected.filter((id) => own.has(id));
}

export function activeBudgetLines(budgets: BudgetsResponse["budgets"]): (BudgetLineDto & { budgetName: string })[] {
  return budgets
    .filter((b) => b.status !== "closed")
    .flatMap((b) => (b.lines ?? []).filter((l) => l.isActive).map((l) => ({ ...l, budgetName: b.name })));
}

/* ── Receipt file preview + finance return (follow-up contract) ── */

export interface ReceiptFileUrlResponse {
  url: string;
  mimeType: string | null;
  fileName: string;
  expiresInSeconds: number;
}

export type ReceiptFileFetcher = () => Promise<ApiResult<ReceiptFileUrlResponse>>;

async function previewRequest(url: string): Promise<ApiResult<ReceiptFileUrlResponse>> {
  const res = await request<ReceiptFileUrlResponse>(url, { cache: "no-store" }, "preview");
  if (!res.ok) {
    if (res.status === 404) return { ...res, message: "No receipt file is attached, or you can't view it." };
    if (res.status === 403) return { ...res, message: "You don't have access to view this receipt file." };
  }
  return res;
}

export const fetchFinanceReceiptFileUrl = (id: string) => previewRequest(urls.financeFileUrl(id));
export const fetchDepartmentReceiptFileUrl = (slug: string, id: string) => previewRequest(urls.deptFileUrl(slug, id));

export type ReceiptFileKind = "image" | "pdf" | "other";

export function receiptFileKind(mimeType: string | null | undefined, fileName: string | null | undefined): ReceiptFileKind {
  const mime = (mimeType ?? "").toLowerCase();
  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("image/")) return "image";
  const name = (fileName ?? "").toLowerCase();
  if (/\.pdf$/.test(name)) return "pdf";
  if (/\.(jpe?g|png|webp|heic|heif)$/.test(name)) return "image";
  return "other";
}

export type FinanceReturnAction = "needs_info" | "reject";
export const MAX_RETURN_REASON_LENGTH = 500;

export function validateReturnReason(reason: string): string | null {
  const t = reason.trim();
  if (!t) return "Add a short note so the person knows what to do.";
  if (t.length > MAX_RETURN_REASON_LENGTH) return `Keep the note to ${MAX_RETURN_REASON_LENGTH} characters or fewer.`;
  return null;
}

export async function returnFinanceReceipt(id: string, input: { action: FinanceReturnAction; reason: string }) {
  const res = await request<{ receipt: ReceiptDto545; action: FinanceReturnAction; reason: string }>(
    urls.financeReturn(id),
    json("POST", { action: input.action, reason: input.reason.trim() }),
    "return"
  );
  if (!res.ok) {
    if (res.status === 403) return { ...res, message: "You can't return or reject a receipt you submitted yourself, or you don't have finance access." };
    if (res.status === 409) return { ...res, message: "This receipt is no longer waiting for review, so it can't be returned or rejected. Refresh to see its latest status." };
    if (res.status === 400) return { ...res, message: "Add a note between 1 and 500 characters, then try again." };
  }
  return res;
}
