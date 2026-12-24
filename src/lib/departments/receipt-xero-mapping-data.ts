import { mapReceiptToXero, type MapperAccount, type MapperBudgetLine, type MapperCard, type MapperRule, type MapperTrackingOption, type MappingResult } from "./receipt-xero-mapper";
import type { Db } from "./receipts-545";

export async function loadMapperData(admin: Db): Promise<{
  rules: MapperRule[];
  accounts: MapperAccount[];
  tracking: MapperTrackingOption[];
  cards: MapperCard[];
  error: unknown;
}> {
  const [rules, accounts, tracking, cards] = await Promise.all([
    admin.from("receipt_category_xero_rules").select("id, department_id, purchase_kind, merchant_pattern, xero_account_code, xero_tracking_option, confidence"),
    admin.from("xero_account_cache").select("code, name, type, status, tax_type, description"),
    admin.from("xero_tracking_cache").select("tracking_category_id, category_name, option_id, option_name, department_id"),
    admin.from("base_payment_cards").select("id, label, xero_bank_account_code, department_id"),
  ]);
  const error = rules.error ?? accounts.error ?? tracking.error ?? null;
  // Cards are optional: a missing base_payment_cards table just disables card suggestions.
  return { rules: rules.data ?? [], accounts: accounts.data ?? [], tracking: tracking.data ?? [], cards: cards.error ? [] : cards.data ?? [], error };
}

export async function loadBudgetLineForMapping(admin: Db, budgetLineId: string | null | undefined): Promise<MapperBudgetLine | null> {
  if (!budgetLineId) return null;
  const { data } = await admin.from("department_budget_lines").select("id, department_id, xero_account_code, xero_tracking_option").eq("id", budgetLineId).maybeSingle();
  return (data as MapperBudgetLine | null) ?? null;
}

export async function departmentName(admin: Db, departmentId: string | null | undefined): Promise<string | null> {
  if (!departmentId) return null;
  const { data } = await admin.from("staff_ministries").select("name").eq("id", departmentId).maybeSingle();
  return data?.name ?? null;
}

/** Load caches/rules and map one receipt. Never throws; returns null mapping on error. */
export async function suggestXeroMapping(
  admin: Db,
  input: { departmentId: string | null; departmentName?: string | null; budgetLineId?: string | null; purchaseKind?: string | null; vendor?: string | null; category?: string | null; paymentCardId?: string | null }
): Promise<{ mapping: MappingResult | null; error: unknown }> {
  const data = await loadMapperData(admin);
  if (data.error) return { mapping: null, error: data.error };
  const [budgetLine, deptName] = await Promise.all([
    loadBudgetLineForMapping(admin, input.budgetLineId),
    input.departmentName !== undefined ? Promise.resolve(input.departmentName) : departmentName(admin, input.departmentId),
  ]);
  return {
    mapping: mapReceiptToXero(
      { departmentId: input.departmentId, departmentName: deptName, budgetLine, purchaseKind: input.purchaseKind, vendor: input.vendor, category: input.category, paymentCardId: input.paymentCardId ?? null },
      { ...data, cards: data.cards }
    ),
    error: null,
  };
}

export function mappingToDto(m: MappingResult | null) {
  if (!m) return null;
  return {
    xeroAccountCode: m.xeroAccountCode,
    xeroTrackingCategory: m.xeroTrackingCategory,
    xeroTrackingOption: m.xeroTrackingOption,
    xeroTaxType: m.xeroTaxType,
    mappingSource: m.mappingSource,
    trackingSource: m.trackingSource,
    ruleId: m.ruleId,
  };
}
