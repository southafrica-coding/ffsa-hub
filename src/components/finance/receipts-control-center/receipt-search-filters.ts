// Search & filter helpers for the Finance Receipts Control Center.
// Kept in the UI folder so src/lib/finance/** and src/app/api/** stay untouched.

import {
  formatRand,
  type FinanceReceiptDto,
  type FunnelResponse,
  type FunnelStage,
  type PaymentMethod,
} from "@/lib/finance/base-receipts-client";

export type SearchStage = FunnelStage | "all";

export interface ReceiptFilters {
  q: string;
  departmentId: string;
  from: string;
  to: string;
  paymentMethod: PaymentMethod | "";
}

export const EMPTY_FILTERS: ReceiptFilters = { q: "", departmentId: "", from: "", to: "", paymentMethod: "" };

/** Exact API enum values (funnel + export.csv validate base_card, cash, personal_reimbursement). */
export const PAYMENT_FILTER_OPTIONS: { value: PaymentMethod | ""; label: string }[] = [
  { value: "", label: "All" },
  { value: "base_card", label: "Base card" },
  { value: "cash", label: "Cash" },
  { value: "personal_reimbursement", label: "Reimbursement" },
];

export const SEARCH_DEBOUNCE_MS = 300;

/** The search API rejects q longer than 100 characters, so the UI never sends more. */
export const MAX_SEARCH_LENGTH = 100;

export function clampSearchQuery(q: string): string {
  const t = q.trim();
  return t.length > MAX_SEARCH_LENGTH ? t.slice(0, MAX_SEARCH_LENGTH).trim() : t;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function params(stage: SearchStage, f: ReceiptFilters, q: string): URLSearchParams {
  const p = new URLSearchParams();
  p.set("stage", stage);
  if (f.departmentId) p.set("departmentId", f.departmentId);
  if (ISO_DATE.test(f.from)) p.set("from", f.from);
  if (ISO_DATE.test(f.to)) p.set("to", f.to);
  if (f.paymentMethod) p.set("paymentMethod", f.paymentMethod);
  const sq = clampSearchQuery(q);
  if (sq) p.set("q", sq);
  return p;
}

/** GET /api/finance/receipts/funnel?stage=&departmentId=&from=&to=&paymentMethod=&q= */
export function funnelSearchUrl(stage: SearchStage, f: ReceiptFilters, q: string = f.q): string {
  return "/api/finance/receipts/funnel?" + params(stage, f, q).toString();
}

/**
 * GET /api/finance/receipts/export.csv with the same filters.
 * The export filters by its "status" param, so a real stage is sent as status; stage and q are also
 * sent for the upcoming search support (unknown params are ignored by the current route).
 */
export function exportSearchUrl(stage: SearchStage, f: ReceiptFilters, q: string = f.q): string {
  const p = params(stage, f, q);
  if (stage !== "all" && stage !== "flagged") p.set("status", stage);
  return "/api/finance/receipts/export.csv?" + p.toString();
}

export type FunnelFetchResult = { ok: true; data: FunnelResponse } | { ok: false; status: number; message: string };

export function funnelErrorMessage(status: number): string {
  if (status === 0) return "Couldn't reach the Hub right now. Check your connection and try again.";
  if (status === 401) return "Your session has ended. Sign in again to continue.";
  if (status === 403) return "You don't have access to finance receipts. Ask the finance team if you need it.";
  if (status === 503) return "Receipts and budgets aren't switched on yet. Please try again later.";
  return "Couldn't load receipts right now. Please try again in a moment.";
}

export async function fetchFunnelSearch(url: string): Promise<FunnelFetchResult> {
  try {
    const res = await fetch(url, { cache: "no-store" });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (!res.ok) return { ok: false, status: res.status, message: funnelErrorMessage(res.status) };
    return { ok: true, data: body as FunnelResponse };
  } catch {
    return { ok: false, status: 0, message: funnelErrorMessage(0) };
  }
}

/** Number of active secondary filters (department, date range counts as one, payment method). */
export function activeFilterCount(f: ReceiptFilters): number {
  return (f.departmentId ? 1 : 0) + (f.from || f.to ? 1 : 0) + (f.paymentMethod ? 1 : 0);
}

export function hasActiveSearchOrFilters(f: ReceiptFilters): boolean {
  return Boolean(f.q.trim()) || activeFilterCount(f) > 0;
}

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
const digits = (s: string) => s.replace(/[^\d.]/g, "");

export interface SearchLookups {
  cardLabel?: (cardId: string | null | undefined) => string | null;
}

/** Instant client-side match across vendor, notes, decision note, submitter, department, card label and amount. */
export function receiptMatchesQuery(r: FinanceReceiptDto, query: string, lookups: SearchLookups = {}): boolean {
  const q = norm(query);
  if (!q) return true;
  const extra = r as FinanceReceiptDto & { submitterNote?: string | null; submittedByEmail?: string | null };
  const hay = [
    r.merchant,
    r.notes,
    r.decisionNote,
    extra.submitterNote,
    r.submittedByName,
    extra.submittedByEmail,
    r.reimbursementOwedToName,
    r.departmentName,
    r.purchaseKind,
    lookups.cardLabel?.(r.paymentCardId) ?? null,
  ]
    .map(norm)
    .join(" | ");
  if (hay.includes(q)) return true;
  const qd = digits(q.replace(",", "."));
  if (qd && /\d/.test(qd)) {
    const raw = (r.amountCents / 100).toFixed(2);
    const formatted = norm(formatRand(r.amountCents));
    if (raw.includes(qd) || raw.replace(".", "").includes(qd.replace(".", "")) || formatted.includes(q) || String(r.amountCents).includes(qd)) return true;
  }
  return false;
}

/**
 * True when the loaded funnel response says the server already searched for the current query.
 * The search-enabled backend echoes the applied q (a trimmed string, or null when there was no
 * search). Older backends omit q, and then the client-side fallback keeps filtering.
 */
export function serverAppliedQuery(data: unknown, currentQ: string): boolean {
  if (!data || typeof data !== "object") return false;
  const echoed = (data as { q?: unknown }).q;
  if (typeof echoed !== "string") return false;
  const current = clampSearchQuery(currentQ);
  return Boolean(current) && echoed.trim() === current;
}

export interface ClientFilterOptions extends SearchLookups {
  /** Skip the q match because the server already applied it (keeps server-only matches, e.g. submitter email). */
  skipQuery?: boolean;
}

/** Client-side fallback for every filter, so results are right even before the server filters on q. */
export function applyClientFilters(receipts: FinanceReceiptDto[], f: ReceiptFilters, lookups: ClientFilterOptions = {}): FinanceReceiptDto[] {
  return receipts.filter((r) => {
    if (f.departmentId && r.departmentId !== f.departmentId) return false;
    if (f.paymentMethod && r.paymentMethod !== f.paymentMethod) return false;
    if (ISO_DATE.test(f.from) && r.receiptDate < f.from) return false;
    if (ISO_DATE.test(f.to) && r.receiptDate > f.to) return false;
    return lookups.skipQuery ? true : receiptMatchesQuery(r, f.q, lookups);
  });
}
