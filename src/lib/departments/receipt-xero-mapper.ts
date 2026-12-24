// Auto-mapper: (department, budgetLine, purchaseKind, vendor) -> Xero coding.
// Strict priority:
//   1. the budget line's explicit xero_account_code
//   2. saved receipt_category_xero_rules (department rule before global rule,
//      merchant-pattern rule before kind-only rule, then highest confidence)
//   3. keyword / department match against the live xero_account_cache and
//      xero_tracking_cache
// Tracking (both Ministries and Schools categories are considered):
//   budget line explicit tracking -> rule tracking -> payment card / bank-account
//   suggestion (live Xero audit) -> department mapping in xero_tracking_cache
//   (Ministries preferred when a department is mapped in both) -> name match.
// Stored xero_mapping_source only allows 'auto' | 'manual' | 'budget_line'
// (545 CHECK), so rule and keyword matches are stored as 'auto'; the finer
// mappingSource below ('budget_line' | 'rule' | 'keyword' | 'none') is returned
// to callers.

export type StoredMappingSource = "auto" | "manual" | "budget_line";
export type MappingSource = "budget_line" | "rule" | "keyword" | "none";
export type TrackingSource = "budget_line" | "rule" | "card" | "department" | "name" | "none";

export interface MapperCard {
  id: string;
  label?: string | null;
  xero_bank_account_code: string | null;
  department_id: string | null;
}

/**
 * Live Xero audit (24 Dec 2026): school / ministry bank accounts imply the tracking option.
 * trackingOption null = the account maps to a Hub department instead (see departmentHint).
 */
export const BANK_ACCOUNT_TRACKING_SUGGESTIONS: ReadonlyArray<{
  bankAccountCode: string;
  bankAccountName: string;
  trackingCategory: string;
  trackingOption: string | null;
  departmentHint?: string;
}> = [
  { bankAccountCode: "5060", bankAccountName: "FFBX", trackingCategory: "Schools", trackingOption: "FFBX 26" },
  { bankAccountCode: "5120", bankAccountName: "SBS", trackingCategory: "Schools", trackingOption: "SBS 2026" },
  { bankAccountCode: "5080", bankAccountName: "L-TRACK", trackingCategory: "Schools", trackingOption: "Ltrack 2026.4" },
  { bankAccountCode: "5110", bankAccountName: "MISSIO", trackingCategory: "Ministries", trackingOption: "Missio - Potch" },
  { bankAccountCode: "5100", bankAccountName: "Events-HULC", trackingCategory: "Ministries", trackingOption: "HULC" },
];

/** Built-in Hub department name -> Xero option suggestions where the names differ. */
export const DEPARTMENT_TRACKING_SUGGESTIONS: ReadonlyArray<{ departmentName: string; trackingCategory: string; trackingOption: string }> = [
  { departmentName: "1040", trackingCategory: "Ministries", trackingOption: "1040 Crossfit" },
  { departmentName: "Ed for Life", trackingCategory: "Ministries", trackingOption: "EFL" },
  { departmentName: "Old Age Home", trackingCategory: "Ministries", trackingOption: "Old Age Ministry" },
  { departmentName: "Prayer & Worship", trackingCategory: "Ministries", trackingOption: "Worship & Prayer" },
  { departmentName: "HULC", trackingCategory: "Ministries", trackingOption: "HULC" },
];

export interface MapperBudgetLine {
  id: string;
  department_id: string;
  xero_account_code: string | null;
  xero_tracking_option: string | null;
}

export interface MapperRule {
  id: string;
  department_id: string | null;
  purchase_kind: string;
  merchant_pattern: string | null;
  xero_account_code: string;
  xero_tracking_option: string | null;
  confidence: number | string;
}

export interface MapperAccount {
  code: string;
  name: string;
  type?: string | null;
  status?: string | null;
  tax_type?: string | null;
  description?: string | null;
}

export interface MapperTrackingOption {
  tracking_category_id: string;
  category_name: string;
  option_id: string;
  option_name: string;
  department_id: string | null;
}

export interface MapperInput {
  departmentId: string | null;
  departmentName?: string | null;
  budgetLine?: MapperBudgetLine | null;
  purchaseKind?: string | null;
  vendor?: string | null;
  category?: string | null;
  paymentCardId?: string | null;
}

export interface MapperData {
  rules: readonly MapperRule[];
  accounts: readonly MapperAccount[];
  tracking: readonly MapperTrackingOption[];
  cards?: readonly MapperCard[];
}

export interface MappingResult {
  xeroAccountCode: string | null;
  xeroTrackingCategory: string | null;
  xeroTrackingOption: string | null;
  xeroTaxType: string | null;
  mappingSource: MappingSource;
  storedMappingSource: StoredMappingSource | null;
  ruleId: string | null;
  trackingSource: TrackingSource;
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

function tokens(s: string): string[] {
  return norm(s).split(/[^a-z0-9&]+/).filter((t) => t.length >= 3);
}

const CATEGORY_ORDER = (name: string) => (norm(name) === "ministries" ? 0 : norm(name) === "schools" ? 1 : 2);

/** Options mapped to a department in xero_tracking_cache (both categories), Ministries first. */
export function mappedTrackingForDepartment(tracking: readonly MapperTrackingOption[], departmentId: string | null): MapperTrackingOption[] {
  if (!departmentId) return [];
  return tracking
    .filter((t) => t.department_id === departmentId)
    .sort((a, b) => CATEGORY_ORDER(a.category_name) - CATEGORY_ORDER(b.category_name));
}

/** Tracking option for a department: Hub-owned department_id mapping first (both categories), then option name = department name. */
export function trackingForDepartment(
  tracking: readonly MapperTrackingOption[],
  departmentId: string | null,
  departmentName?: string | null
): MapperTrackingOption | null {
  const mapped = mappedTrackingForDepartment(tracking, departmentId)[0];
  if (mapped) return mapped;
  if (departmentName) {
    const byName = tracking.find((t) => norm(t.option_name) === norm(departmentName));
    if (byName) return byName;
    const sug = DEPARTMENT_TRACKING_SUGGESTIONS.find((d) => norm(d.departmentName) === norm(departmentName));
    if (sug) {
      const hit = tracking.find((t) => norm(t.option_name) === norm(sug.trackingOption) && norm(t.category_name) === norm(sug.trackingCategory));
      if (hit) return hit;
    }
  }
  return null;
}

/** Find a tracking option by name, optionally within a category (case-insensitive). */
export function trackingByOptionName(
  tracking: readonly MapperTrackingOption[],
  optionName: string | null | undefined,
  categoryName?: string | null
): MapperTrackingOption | null {
  if (!optionName) return null;
  const hits = tracking.filter((t) => norm(t.option_name) === norm(optionName));
  if (categoryName) return hits.find((t) => norm(t.category_name) === norm(categoryName)) ?? null;
  return hits.sort((a, b) => CATEGORY_ORDER(a.category_name) - CATEGORY_ORDER(b.category_name))[0] ?? null;
}

/** Card / bank-account tracking suggestion from the live audit, only if that option exists in the cache. */
export function trackingForCard(
  tracking: readonly MapperTrackingOption[],
  card: MapperCard | null | undefined
): MapperTrackingOption | null {
  const code = card?.xero_bank_account_code?.trim();
  if (!code) return null;
  const sug = BANK_ACCOUNT_TRACKING_SUGGESTIONS.find((b) => b.bankAccountCode === code);
  if (!sug || !sug.trackingOption) return null;
  return trackingByOptionName(tracking, sug.trackingOption, sug.trackingCategory);
}


function ruleMatches(rule: MapperRule, input: MapperInput): boolean {
  if (rule.department_id !== null && rule.department_id !== input.departmentId) return false;
  const kind = norm(input.purchaseKind) || norm(input.category);
  if (!kind || norm(rule.purchase_kind) !== kind) return false;
  if (rule.merchant_pattern) {
    const vendor = norm(input.vendor);
    if (!vendor || !vendor.includes(norm(rule.merchant_pattern))) return false;
  }
  return true;
}

function ruleRank(rule: MapperRule): [number, number, number] {
  return [rule.department_id !== null ? 1 : 0, rule.merchant_pattern ? 1 : 0, Number(rule.confidence) || 0];
}

function better(a: MapperRule, b: MapperRule): boolean {
  const ra = ruleRank(a);
  const rb = ruleRank(b);
  for (let i = 0; i < 3; i++) if (ra[i] !== rb[i]) return ra[i] > rb[i];
  return false;
}

const EXPENSE_TYPES = new Set(["EXPENSE", "OVERHEADS", "DIRECTCOSTS", "DEPRECIATN"]);

function keywordAccount(accounts: readonly MapperAccount[], input: MapperInput): MapperAccount | null {
  const words = new Set([...tokens(input.purchaseKind ?? ""), ...tokens(input.category ?? ""), ...tokens(input.vendor ?? "")]);
  if (words.size === 0) return null;
  let best: { acct: MapperAccount; score: number } | null = null;
  for (const acct of accounts) {
    if (acct.status && norm(acct.status) !== "active") continue;
    if (acct.type && !EXPENSE_TYPES.has(acct.type.toUpperCase())) continue;
    const nameTokens = new Set([...tokens(acct.name), ...tokens(acct.description ?? "")]);
    let score = 0;
    for (const w of words) if (nameTokens.has(w)) score += 1;
    if (score > 0 && (!best || score > best.score)) best = { acct, score };
  }
  return best?.acct ?? null;
}

type Tracking = { xeroTrackingCategory: string | null; xeroTrackingOption: string | null; trackingSource: TrackingSource };
const NO_TRACKING: Tracking = { xeroTrackingCategory: null, xeroTrackingOption: null, trackingSource: "none" };

function fromOption(t: MapperTrackingOption, source: TrackingSource): Tracking {
  return { xeroTrackingCategory: t.category_name, xeroTrackingOption: t.option_name, trackingSource: source };
}

/** An explicit option name (budget line / rule): look it up across both categories, else keep the name as written. */
function explicitTracking(data: MapperData, optionName: string, source: TrackingSource): Tracking {
  const t = trackingByOptionName(data.tracking, optionName);
  return t ? fromOption(t, source) : { xeroTrackingCategory: null, xeroTrackingOption: optionName.trim(), trackingSource: source };
}

/** Fallback tracking: card/bank-account suggestion -> department mapping -> department name match. */
function fallbackTracking(input: MapperInput, data: MapperData): Tracking {
  const card = input.paymentCardId ? (data.cards ?? []).find((c) => c.id === input.paymentCardId) : null;
  const byCard = trackingForCard(data.tracking, card);
  if (byCard) return fromOption(byCard, "card");
  const mapped = mappedTrackingForDepartment(data.tracking, input.departmentId)[0];
  if (mapped) return fromOption(mapped, "department");
  const byName = trackingForDepartment(data.tracking, null, input.departmentName);
  if (byName) return fromOption(byName, "name");
  return NO_TRACKING;
}

function pickTracking(input: MapperInput, data: MapperData, candidates: Array<[string | null | undefined, TrackingSource]>): Tracking {
  for (const [name, source] of candidates) {
    if (name && name.trim()) return explicitTracking(data, name, source);
  }
  return fallbackTracking(input, data);
}

export function mapReceiptToXero(input: MapperInput, data: MapperData): MappingResult {
  const taxFor = (code: string | null) => (code ? data.accounts.find((a) => a.code === code)?.tax_type ?? null : null);
  const strip = (t: Tracking) => ({ xeroTrackingCategory: t.xeroTrackingCategory, xeroTrackingOption: t.xeroTrackingOption, trackingSource: t.trackingSource });

  // 1. Budget line's explicit code.
  const line = input.budgetLine;
  if (line && line.xero_account_code?.trim() && (!input.departmentId || line.department_id === input.departmentId)) {
    const code = line.xero_account_code.trim();
    return {
      xeroAccountCode: code,
      ...strip(pickTracking(input, data, [[line.xero_tracking_option, "budget_line"]])),
      xeroTaxType: taxFor(code),
      mappingSource: "budget_line",
      storedMappingSource: "budget_line",
      ruleId: null,
    };
  }

  // 2. Saved rules.
  let bestRule: MapperRule | null = null;
  for (const rule of data.rules) {
    if (!ruleMatches(rule, input)) continue;
    if (!bestRule || better(rule, bestRule)) bestRule = rule;
  }
  if (bestRule) {
    return {
      xeroAccountCode: bestRule.xero_account_code,
      ...strip(pickTracking(input, data, [[bestRule.xero_tracking_option, "rule"], [line?.xero_tracking_option, "budget_line"]])),
      xeroTaxType: taxFor(bestRule.xero_account_code),
      mappingSource: "rule",
      storedMappingSource: "auto",
      ruleId: bestRule.id,
    };
  }

  // 3. Keyword / department match against live caches.
  const acct = keywordAccount(data.accounts, input);
  const tracking = pickTracking(input, data, [[line?.xero_tracking_option, "budget_line"]]);
  if (acct || tracking.xeroTrackingOption) {
    return {
      xeroAccountCode: acct?.code ?? null,
      ...strip(tracking),
      xeroTaxType: acct?.tax_type ?? null,
      mappingSource: "keyword",
      storedMappingSource: "auto",
      ruleId: null,
    };
  }
  return {
    xeroAccountCode: null,
    xeroTrackingCategory: null,
    xeroTrackingOption: null,
    xeroTaxType: null,
    mappingSource: "none",
    storedMappingSource: null,
    ruleId: null,
    trackingSource: "none",
  };
}
