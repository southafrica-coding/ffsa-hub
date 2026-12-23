// Wave 4 UI contracts & pure helpers for Prayer & Worship + Base Receipts.
// Aligned with PR #903 (origin/hub-backend/prayer-worship-pco-receipts) + v2 adjustments:
// 1. Prayer Burn statuses use "live" (not "active"); slotMinutes must be a multiple of 15; slot notes are manager-only.
// 2. Musician Evaluations Funnel disables self-evaluation (applicantId !== viewerId).
// 3. PCO Schedule renders calm plain-English fallbacks when unconfigured or unavailable.
// 4. Base Receipts enforce category <= 64 chars, canReview gated to canEditBudget, no self-approval, and calm 503 fallback.

export const PRAYER_BURN_STATUSES = ["draft", "open", "live", "completed", "cancelled"] as const;
export type PrayerBurnStatus = (typeof PRAYER_BURN_STATUSES)[number];

export const BURN_SLOT_MINUTE_OPTIONS = [15, 30, 45, 60, 90, 120, 180, 240] as const;
export const MIN_BURN_SLOT_MINUTES = 15;
export const MAX_BURN_SLOT_MINUTES = 360;
export const BURN_SLOT_STEP_MINUTES = 15;
export const MAX_BURN_NOTES_LENGTH = 500;

export type BurnSlotRole = "worship_leader" | "intercessor";
export type BurnSlotAction = "claim" | "release";

export interface PrayerBurnSummaryDto {
  totalSlots: number;
  filledWorshipSlots: number;
  filledIntercessorSlots: number;
  fullyFilledSlots: number;
  openSlots: number;
}

export interface PrayerBurnDto {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  slotMinutes: number;
  status: PrayerBurnStatus;
  createdAt: string | null;
  summary?: PrayerBurnSummaryDto;
}

export interface PrayerBurnSlotDto {
  id: string;
  burnId: string;
  startsAt: string;
  endsAt: string;
  worshipLeaderId: string | null;
  worshipLeaderName: string | null;
  intercessorId: string | null;
  intercessorName: string | null;
  notes: string | null;
}

export interface PrayerBurnListResponse {
  canManage: boolean;
  burns: PrayerBurnDto[];
}

export interface PrayerBurnDetailResponse {
  canManage: boolean;
  burn: PrayerBurnDto;
  slots: PrayerBurnSlotDto[];
}

export function isPrayerBurnStatus(value: unknown): value is PrayerBurnStatus {
  return typeof value === "string" && (PRAYER_BURN_STATUSES as readonly string[]).includes(value);
}

/** Normalizes any legacy "active" status to v2 "live" on read; writes always send "live". */
export function normalizeBurnStatus(value: unknown): PrayerBurnStatus {
  if (value === "active") return "live";
  return isPrayerBurnStatus(value) ? value : "open";
}

export function burnStatusLabel(status: PrayerBurnStatus): string {
  switch (status) {
    case "draft":
      return "Draft";
    case "open":
      return "Open for sign-up";
    case "live":
      return "Live now";
    case "completed":
      return "Completed";
    case "cancelled":
      return "Cancelled";
  }
}

export function isValidBurnSlotMinutes(minutes: number): boolean {
  return (
    Number.isInteger(minutes) &&
    minutes >= MIN_BURN_SLOT_MINUTES &&
    minutes <= MAX_BURN_SLOT_MINUTES &&
    minutes % BURN_SLOT_STEP_MINUTES === 0
  );
}

export function canEditBurnSlotNotes(canManage: boolean): boolean {
  return canManage === true;
}

export function validateCreateBurnInput(input: {
  title: string;
  startsAt: string;
  endsAt: string;
  slotMinutes: number;
  status: PrayerBurnStatus;
}): { ok: true } | { ok: false; error: string } {
  const title = input.title.trim();
  if (!title) return { ok: false, error: "Give this prayer burn a short title." };
  if (title.length > 160) return { ok: false, error: "Title must be 160 characters or fewer." };
  const startMs = Date.parse(input.startsAt);
  const endMs = Date.parse(input.endsAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return { ok: false, error: "Choose valid start and end times." };
  }
  if (endMs <= startMs) return { ok: false, error: "End time must be after the start time." };
  if (!isValidBurnSlotMinutes(input.slotMinutes)) {
    return {
      ok: false,
      error: "Watch slot length must be a multiple of 15 minutes (between 15 and 360 minutes).",
    };
  }
  if (!isPrayerBurnStatus(input.status)) {
    return { ok: false, error: "Choose a valid burn status." };
  }
  const slotCount = Math.ceil((endMs - startMs) / (input.slotMinutes * 60 * 1000));
  if (slotCount > 336) {
    return {
      ok: false,
      error: `That schedule would create ${slotCount} slots (maximum 336). Use longer slots or a shorter window.`,
    };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// 4-Stage Musician Evaluations Funnel
// ---------------------------------------------------------------------------

export const EVALUATION_FUNNEL_STAGES = [
  "applied",
  "scheduled",
  "evaluated",
  "signed_off",
  "coaching",
] as const;
export type EvaluationFunnelStage = (typeof EVALUATION_FUNNEL_STAGES)[number];

export interface FunnelCandidateDto {
  id: string;
  applicantId: string;
  applicantName: string | null;
  stage: EvaluationFunnelStage;
  rawStatus: string;
  evaluatorId: string | null;
  evaluatorName: string | null;
  background: string | null;
  decisionNote: string | null;
  assignedAt: string | null;
  decidedAt: string | null;
  createdAt: string | null;
  latestEvaluation: {
    id: string;
    notes: string | null;
    metAt: string | null;
    createdAt: string | null;
    evaluatorId: string | null;
  } | null;
  seats: Array<{ seatTypeId: string; previouslyEvaluated: boolean }>;
  skills: Array<{ id: string; name: string; category: string | null }>;
}

export interface FunnelListResponse {
  stages: EvaluationFunnelStage[];
  counts: Record<EvaluationFunnelStage, number>;
  canManage: boolean;
  canEvaluate: boolean;
  scope: "all" | "own";
  candidates: FunnelCandidateDto[];
}

export function funnelStageLabel(stage: EvaluationFunnelStage): string {
  switch (stage) {
    case "applied":
      return "Applied";
    case "scheduled":
      return "Scheduled";
    case "evaluated":
      return "Evaluated";
    case "signed_off":
      return "Signed off";
    case "coaching":
      return "Coaching";
  }
}

export function funnelStageHint(stage: EvaluationFunnelStage): string {
  switch (stage) {
    case "applied":
      return "Waiting for a coordinator to assign an evaluator";
    case "scheduled":
      return "Evaluator assigned; ready to meet and listen";
    case "evaluated":
      return "Notes recorded; ready for final sign-off or coaching";
    case "signed_off":
      return "Cleared to serve in the prayer room";
    case "coaching":
      return "Growing with coaching before next evaluation";
  }
}

/** v2 guard: a viewer can never evaluate or decide their own application. */
export function isSelfApplication(candidate: Pick<FunnelCandidateDto, "applicantId">, viewerId: string): boolean {
  return Boolean(viewerId) && candidate.applicantId === viewerId;
}

export function canEvaluateCandidate(
  candidate: Pick<FunnelCandidateDto, "applicantId">,
  viewerId: string,
  canEvaluate: boolean
): boolean {
  if (!canEvaluate) return false;
  return !isSelfApplication(candidate, viewerId);
}

export function allowedNextFunnelStages(
  currentStage: EvaluationFunnelStage,
  canManage: boolean,
  canEvaluateThisCandidate: boolean
): EvaluationFunnelStage[] {
  if (!canEvaluateThisCandidate) return [];
  switch (currentStage) {
    case "applied":
      return canManage ? ["scheduled"] : [];
    case "scheduled":
      return canManage ? ["evaluated", "applied"] : ["evaluated"];
    case "evaluated":
      return canManage ? ["signed_off", "coaching", "scheduled"] : ["signed_off", "coaching"];
    case "coaching":
      return canManage ? ["scheduled", "evaluated"] : ["evaluated"];
    case "signed_off":
      return [];
  }
}

// ---------------------------------------------------------------------------
// Read-Only PCO Schedule
// ---------------------------------------------------------------------------

export type PcoServiceKey = "prayer_room" | "ministry_nights";
export type PcoScheduleStatus = "ok" | "not_configured" | "unavailable";

export interface PcoServiceTypeSummary {
  key: PcoServiceKey;
  id: string;
  name: string;
}

export interface PcoTeamAssignment {
  id: string;
  teamName: string;
  positionName: string;
  personName: string;
  status: "confirmed" | "unconfirmed" | "declined" | "unknown";
}

export interface PcoPlanItem {
  id: string;
  title: string;
  itemType: "song" | "header" | "media" | "item";
  lengthSeconds: number | null;
  keyName: string | null;
  servicePosition: "pre" | "during" | "post";
  description: string | null;
}

export interface PcoSchedulePlan {
  id: string;
  serviceKey: PcoServiceKey;
  serviceTypeId: string;
  serviceTypeName: string;
  title: string | null;
  seriesTitle: string | null;
  dates: string;
  sortDate: string | null;
  updatedAt: string | null;
  assignments: PcoTeamAssignment[];
  items: PcoPlanItem[];
}

export interface PcoScheduleResponse {
  status: PcoScheduleStatus;
  serviceTypes: PcoServiceTypeSummary[];
  plans: PcoSchedulePlan[];
  fetchedAt: string;
  error?: string;
}

export function getPcoFallbackCopy(status: Exclude<PcoScheduleStatus, "ok">): {
  title: string;
  description: string;
} {
  if (status === "not_configured") {
    return {
      title: "Planning Center isn't connected yet",
      description:
        "Once Planning Center credentials are added for this Hub, upcoming Prayer Room and Ministry Nights plans will appear here automatically.",
    };
  }
  return {
    title: "Planning Center schedule is temporarily unavailable",
    description:
      "We couldn't reach Planning Center right now. Your schedules are safe in Planning Center — try refreshing in a moment.",
  };
}

// ---------------------------------------------------------------------------
// Base Receipts (Department Receipts)
// ---------------------------------------------------------------------------

export const DEPARTMENT_RECEIPT_STATUSES = ["submitted", "approved", "synced_xero", "rejected"] as const;
export type DepartmentReceiptStatus = (typeof DEPARTMENT_RECEIPT_STATUSES)[number];

export const MAX_RECEIPT_CATEGORY_LENGTH = 64;
export const MAX_RECEIPT_MERCHANT_LENGTH = 160;
export const MAX_RECEIPT_AMOUNT_CENTS = 100_000_000; // R1,000,000.00
export const MAX_RECEIPT_NOTE_LENGTH = 500;

export const RECEIPT_CATEGORY_SUGGESTIONS = [
  "Equipment",
  "Hospitality",
  "Supplies",
  "Fuel & Travel",
  "Venue",
  "Production",
] as const;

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
  xeroSyncedAt: string | null;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  decisionNote: string | null;
  createdAt: string | null;
}

export interface DepartmentReceiptSummaryDto {
  totalCount: number;
  totalAmountCents: number;
  submittedCount: number;
  approvedCount: number;
  syncedXeroCount: number;
  rejectedCount: number;
}

/** Exact #903 GET /receipts summary shape. */
export interface DepartmentReceiptSummaryResponse {
  totalCount?: number;
  totalAmountCents?: number;
  byStatus?: Partial<Record<DepartmentReceiptStatus, number>>;
}

export function computeReceiptSummary(receipts: readonly Pick<DepartmentReceiptDto, "amountCents" | "status">[]): DepartmentReceiptSummaryDto {
  const out: DepartmentReceiptSummaryDto = {
    totalCount: receipts.length,
    totalAmountCents: 0,
    submittedCount: 0,
    approvedCount: 0,
    syncedXeroCount: 0,
    rejectedCount: 0,
  };
  for (const r of receipts) {
    out.totalAmountCents += Number.isFinite(r.amountCents) ? r.amountCents : 0;
    if (r.status === "submitted") out.submittedCount += 1;
    else if (r.status === "approved") out.approvedCount += 1;
    else if (r.status === "synced_xero") out.syncedXeroCount += 1;
    else if (r.status === "rejected") out.rejectedCount += 1;
  }
  return out;
}

/** Maps #903's summary.byStatus shape to flat tile counts; falls back to counting receipts when byStatus is missing. */
export function normalizeReceiptSummary(
  raw: DepartmentReceiptSummaryResponse | DepartmentReceiptSummaryDto | null | undefined,
  receipts: readonly Pick<DepartmentReceiptDto, "amountCents" | "status">[]
): DepartmentReceiptSummaryDto {
  const fallback = computeReceiptSummary(receipts);
  if (!raw || typeof raw !== "object") return fallback;
  const num = (v: unknown, fb: number) => (typeof v === "number" && Number.isFinite(v) ? v : fb);
  const by = (raw as DepartmentReceiptSummaryResponse).byStatus;
  if (by && typeof by === "object") {
    return {
      totalCount: num(raw.totalCount, fallback.totalCount),
      totalAmountCents: num(raw.totalAmountCents, fallback.totalAmountCents),
      submittedCount: num(by.submitted, 0),
      approvedCount: num(by.approved, 0),
      syncedXeroCount: num(by.synced_xero, 0),
      rejectedCount: num(by.rejected, 0),
    };
  }
  const flat = raw as Partial<DepartmentReceiptSummaryDto>;
  if (typeof flat.submittedCount === "number") {
    return {
      totalCount: num(flat.totalCount, fallback.totalCount),
      totalAmountCents: num(flat.totalAmountCents, fallback.totalAmountCents),
      submittedCount: num(flat.submittedCount, 0),
      approvedCount: num(flat.approvedCount, 0),
      syncedXeroCount: num(flat.syncedXeroCount, 0),
      rejectedCount: num(flat.rejectedCount, 0),
    };
  }
  return fallback;
}

export interface FunnelEvaluatorOption {
  id: string;
  name: string;
}

/**
 * Picks the evaluator to send when scheduling: the chosen one, else the candidate's
 * current evaluator, else the signed-in viewer when they aren't the applicant.
 */
export function resolveScheduleEvaluatorId(input: {
  chosen?: string | null;
  currentEvaluatorId?: string | null;
  viewerId: string;
  applicantId: string;
}): string | null {
  if (input.chosen) return input.chosen;
  if (input.currentEvaluatorId) return input.currentEvaluatorId;
  if (input.viewerId && input.viewerId !== input.applicantId) return input.viewerId;
  return null;
}

export interface DepartmentReceiptsListResponse {
  department: { id: string; slug: string; name: string };
  canReview: boolean;
  receipts: DepartmentReceiptDto[];
  summary: DepartmentReceiptSummaryDto;
}

export interface ReceiptDecisionResponse {
  receipt: DepartmentReceiptDto;
  decision: {
    action: "approve" | "reject";
    decidedBy: string;
    decidedAt: string;
    note: string | null;
  };
  xero: {
    attempted: boolean;
    synced: boolean;
    skipped?: string;
    xeroRef: string | null;
  };
}

/** Normalizes v1/v2 receipt payloads (camelCase or snake_case review & Xero fields). */
export function normalizeReceiptDto(raw: Record<string, unknown>): DepartmentReceiptDto {
  const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
  const reqStr = (v: unknown): string => (typeof v === "string" ? v : "");
  const rawStatus = raw.status;
  const status: DepartmentReceiptStatus =
    typeof rawStatus === "string" && (DEPARTMENT_RECEIPT_STATUSES as readonly string[]).includes(rawStatus)
      ? (rawStatus as DepartmentReceiptStatus)
      : "submitted";

  return {
    id: reqStr(raw.id),
    departmentId: reqStr(raw.departmentId ?? raw.department_id),
    submittedBy: reqStr(raw.submittedBy ?? raw.submitted_by),
    submittedByName: str(raw.submittedByName ?? raw.submitted_by_name),
    amountCents: Number(raw.amountCents ?? raw.amount_cents ?? 0),
    merchant: reqStr(raw.merchant),
    receiptDate: reqStr(raw.receiptDate ?? raw.receipt_date),
    storagePath: reqStr(raw.storagePath ?? raw.storage_path),
    category: reqStr(raw.category),
    status,
    xeroRef: str(raw.xeroRef ?? raw.xero_ref),
    xeroSyncedAt: str(raw.xeroSyncedAt ?? raw.xero_synced_at),
    reviewedBy: str(raw.reviewedBy ?? raw.reviewed_by),
    reviewedByName: str(raw.reviewedByName ?? raw.reviewed_by_name),
    reviewedAt: str(raw.reviewedAt ?? raw.reviewed_at),
    decisionNote: str(raw.decisionNote ?? raw.decision_note),
    createdAt: str(raw.createdAt ?? raw.created_at),
  };
}

/** v2 guard: canReview is gated strictly to canEditBudget. */
export function canReviewReceiptsFromAccess(access: { canEditBudget?: boolean } | null | undefined): boolean {
  return access?.canEditBudget === true;
}

/** v2 guard: a submitter can never approve or reject their own receipt. */
export function isOwnReceipt(receipt: Pick<DepartmentReceiptDto, "submittedBy">, viewerId: string): boolean {
  return Boolean(viewerId) && receipt.submittedBy === viewerId;
}

export function canDecideReceipt(
  receipt: Pick<DepartmentReceiptDto, "submittedBy" | "status">,
  viewerId: string,
  canReview: boolean
): boolean {
  if (!canReview) return false;
  if (receipt.status !== "submitted") return false;
  return !isOwnReceipt(receipt, viewerId);
}

export function receiptStatusLabel(status: DepartmentReceiptStatus): string {
  switch (status) {
    case "submitted":
      return "Needs review";
    case "approved":
      return "Approved";
    case "synced_xero":
      return "Synced to Xero";
    case "rejected":
      return "Rejected";
  }
}

export function parseRandInputToCents(raw: string): number | null {
  const cleaned = raw.trim().replace(/^R/i, "").replace(/[\s,]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const cents = Math.round(Number(cleaned) * 100);
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > MAX_RECEIPT_AMOUNT_CENTS) return null;
  return cents;
}

export function formatRandFromCents(cents: number): string {
  const value = (Number.isFinite(cents) ? cents : 0) / 100;
  return `R${value.toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDateString(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isSafeReceiptStoragePath(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500) return false;
  if (trimmed.startsWith("/") || trimmed.includes("..") || trimmed.includes("\0") || trimmed.includes("://")) {
    return false;
  }
  return /^[a-zA-Z0-9._/@-]+$/.test(trimmed);
}

export function validateReceiptFormInput(input: {
  amountRand: string;
  merchant: string;
  receiptDate: string;
  category: string;
  storagePath: string;
}):
  | { ok: true; payload: { amountCents: number; merchant: string; receiptDate: string; category: string; storagePath: string } }
  | { ok: false; error: string } {
  const amountCents = parseRandInputToCents(input.amountRand);
  if (amountCents === null) {
    return { ok: false, error: "Enter a valid amount in Rands (for example, 245.50)." };
  }
  const merchant = input.merchant.trim();
  if (!merchant) return { ok: false, error: "Enter the shop or vendor name." };
  if (merchant.length > MAX_RECEIPT_MERCHANT_LENGTH) {
    return { ok: false, error: `Vendor name must be ${MAX_RECEIPT_MERCHANT_LENGTH} characters or fewer.` };
  }
  const receiptDate = input.receiptDate.trim();
  if (!isValidIsoDateString(receiptDate)) {
    return { ok: false, error: "Choose a valid receipt date." };
  }
  const category = input.category.trim();
  if (!category) return { ok: false, error: "Choose or enter a budget category." };
  if (category.length > MAX_RECEIPT_CATEGORY_LENGTH) {
    return {
      ok: false,
      error: `Category must be ${MAX_RECEIPT_CATEGORY_LENGTH} characters or fewer.`,
    };
  }
  const storagePath = input.storagePath.trim();
  if (!isSafeReceiptStoragePath(storagePath)) {
    return {
      ok: false,
      error: "Add a valid receipt file path (letters, numbers, slashes, dots, dashes, or underscores — no full URLs).",
    };
  }
  return { ok: true, payload: { amountCents, merchant, receiptDate, category, storagePath } };
}

// ---------------------------------------------------------------------------
// Calm, plain-English error handling (never leaks raw server error strings)
// ---------------------------------------------------------------------------

export interface Wave4ApiError {
  status: number;
  isPreMigration: boolean;
  message: string;
}

export function mapWave4HttpError(status: number, context: "burns" | "funnel" | "pco" | "receipts"): Wave4ApiError {
  if (status === 503) {
    const preMigrationMessages: Record<typeof context, string> = {
      burns: "Prayer burns aren't set up yet. Check back once the Prayer Burn database update is complete.",
      funnel: "The evaluations funnel isn't available yet. Check back soon.",
      pco: "Planning Center isn't connected yet. Once credentials are added, upcoming plans will appear here.",
      receipts: "Department receipts aren't set up yet. Once the receipts database update is complete, you can submit and review receipts here.",
    };
    return { status, isPreMigration: true, message: preMigrationMessages[context] };
  }
  if (status === 401) {
    return { status, isPreMigration: false, message: "Your session expired. Sign in again to continue." };
  }
  if (status === 403) {
    const forbiddenMessages: Record<typeof context, string> = {
      burns: "You don't have permission to make that change on this prayer burn.",
      funnel: "You don't have permission to update this evaluation.",
      pco: "You don't have access to view the Planning Center schedule.",
      receipts: "You don't have permission to perform that action on department receipts.",
    };
    return { status, isPreMigration: false, message: forbiddenMessages[context] };
  }
  if (status === 404) {
    return { status, isPreMigration: false, message: "That item could not be found. It may have been removed." };
  }
  if (status === 409) {
    const conflictMessages: Record<typeof context, string> = {
      burns: "That watch slot just changed. Refreshing so you see the latest sign-ups.",
      funnel: "This candidate's stage was just updated by someone else. Refresh to see the latest stage.",
      pco: "The schedule changed while loading. Try refreshing.",
      receipts: "This receipt has already been reviewed. Refreshing to show the latest decision.",
    };
    return { status, isPreMigration: false, message: conflictMessages[context] };
  }
  if (status === 400) {
    return { status, isPreMigration: false, message: "Please check the details you entered and try again." };
  }
  return { status, isPreMigration: false, message: "Something went wrong loading this section. Try again in a moment." };
}
