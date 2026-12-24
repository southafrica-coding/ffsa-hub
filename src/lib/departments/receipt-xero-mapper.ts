// Auto-mapper: (department, budgetLine, purchaseKind, vendor) -> Xero coding.
// Strict priority:
//   1. the budget line's explicit xero_account_code
//   2. saved receipt_category_xero_rules (department rule before global rule,
//      merchant-pattern rule before kind-only rule, then highest confidence)
//   3. keyword / department match against the live xero_account_cache and
//      xero_tracking_cache
// Stored xero_mapping_source only allows 'auto' | 'manual' | 'budget_line'
// (545 CHECK), so rule and keyword matches are stored as 'auto'; the finer
// mappingSource below ('budget_line' | 'rule' | 'keyword' | 'none') is returned
// to callers.

export type StoredMappingSource = "auto" | "manual" | "budget_line";
export type MappingSource = "budget_line" | "rule" | "keyword" | "none";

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
}

export interface MapperData {
  rules: readonly MapperRule[];
  accounts: readonly MapperAccount[];
  tracking: readonly MapperTrackingOption[];
}

export interface MappingResult {
  xeroAccountCode: string | null;
  xeroTrackingCategory: string | null;
  xeroTrackingOption: string | null;
  xeroTaxType: string | null;
  mappingSource: MappingSource;
  storedMappingSource: StoredMappingSource | null;
  ruleId: string | null;
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase().replace(/\s+/g, " ");

function tokens(s: string): string[] {
  return norm(s).split(/[^a-z0-9&]+/).filter((t) => t.length >= 3);
}

/** Tracking option for a department: Hub-owned department_id mapping first, then option name = department name. */
export function trackingForDepartment(
  tracking: readonly MapperTrackingOption[],
  departmentId: string | null,
  departmentName?: string | null
): MapperTrackingOption | null {
  if (departmentId) {
    const mapped = tracking.find((t) => t.department_id === departmentId);
    if (mapped) return mapped;
  }
  if (departmentName) {
    const byName = tracking.find((t) => norm(t.option_name) === norm(departmentName));
    if (byName) return byName;
  }
  return null;
}

export function trackingByOptionName(tracking: readonly MapperTrackingOption[], optionName: string | null | undefined): MapperTrackingOption | null {
  if (!optionName) return null;
  return tracking.find((t) => norm(t.option_name) === norm(optionName)) ?? null;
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

export function mapReceiptToXero(input: MapperInput, data: MapperData): MappingResult {
  const deptTracking = trackingForDepartment(data.tracking, input.departmentId, input.departmentName);
  const taxFor = (code: string | null) => (code ? data.accounts.find((a) => a.code === code)?.tax_type ?? null : null);
  const withTracking = (optionName: string | null | undefined) => {
    const t = trackingByOptionName(data.tracking, optionName) ?? (optionName ? null : deptTracking);
    return {
      xeroTrackingCategory: t?.category_name ?? null,
      xeroTrackingOption: t?.option_name ?? (optionName?.trim() || deptTracking?.option_name || null),
    };
  };

  // 1. Budget line's explicit code.
  const line = input.budgetLine;
  if (line && line.xero_account_code?.trim() && (!input.departmentId || line.department_id === input.departmentId)) {
    const code = line.xero_account_code.trim();
    return {
      xeroAccountCode: code,
      ...withTracking(line.xero_tracking_option),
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
      ...withTracking(bestRule.xero_tracking_option ?? line?.xero_tracking_option ?? null),
      xeroTaxType: taxFor(bestRule.xero_account_code),
      mappingSource: "rule",
      storedMappingSource: "auto",
      ruleId: bestRule.id,
    };
  }

  // 3. Keyword / department match against live caches.
  const acct = keywordAccount(data.accounts, input);
  const tracking = line?.xero_tracking_option ? withTracking(line.xero_tracking_option) : withTracking(null);
  if (acct || tracking.xeroTrackingOption) {
    return {
      xeroAccountCode: acct?.code ?? null,
      ...tracking,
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
  };
}
