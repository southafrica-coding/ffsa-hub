import { describe, expect, it } from "vitest";
import { mapReceiptToXero, trackingForDepartment, type MapperData } from "./receipt-xero-mapper";

const data: MapperData = {
  rules: [
    { id: "global-kind", department_id: null, purchase_kind: "Fuel", merchant_pattern: null, xero_account_code: "500", xero_tracking_option: null, confidence: 0.8 },
    { id: "dept-kind", department_id: "d1", purchase_kind: "fuel", merchant_pattern: null, xero_account_code: "510", xero_tracking_option: null, confidence: 0.8 },
    { id: "dept-merchant", department_id: "d1", purchase_kind: "Fuel", merchant_pattern: "engen", xero_account_code: "520", xero_tracking_option: "Media", confidence: 0.5 },
  ],
  accounts: [
    { code: "600", name: "Groceries & Catering", type: "EXPENSE", status: "ACTIVE", tax_type: "INPUT2" },
    { code: "200", name: "Sales groceries", type: "REVENUE", status: "ACTIVE" },
    { code: "610", name: "Fuel", type: "EXPENSE", status: "ARCHIVED" },
  ],
  tracking: [
    { tracking_category_id: "c1", category_name: "Department", option_id: "o1", option_name: "Prayer & Worship", department_id: "d1" },
    { tracking_category_id: "c1", category_name: "Department", option_id: "o2", option_name: "Media", department_id: null },
  ],
};

describe("receipt Xero auto-mapper", () => {
  it("uses the budget line's explicit code first", () => {
    const m = mapReceiptToXero(
      { departmentId: "d1", budgetLine: { id: "l1", department_id: "d1", xero_account_code: "450", xero_tracking_option: null }, purchaseKind: "Fuel", vendor: "Engen" },
      data
    );
    expect(m).toMatchObject({ xeroAccountCode: "450", mappingSource: "budget_line", storedMappingSource: "budget_line", xeroTrackingOption: "Prayer & Worship", xeroTrackingCategory: "Department" });
  });

  it("ignores a budget line from another department", () => {
    const m = mapReceiptToXero({ departmentId: "d1", budgetLine: { id: "l9", department_id: "d2", xero_account_code: "999", xero_tracking_option: null }, purchaseKind: "Fuel" }, data);
    expect(m.mappingSource).toBe("rule");
  });

  it("prefers department + merchant rules over department and global kind rules", () => {
    expect(mapReceiptToXero({ departmentId: "d1", purchaseKind: "Fuel", vendor: "Engen Vaalpark" }, data)).toMatchObject({ xeroAccountCode: "520", ruleId: "dept-merchant", xeroTrackingOption: "Media", storedMappingSource: "auto" });
    expect(mapReceiptToXero({ departmentId: "d1", purchaseKind: "Fuel", vendor: "Shell" }, data)).toMatchObject({ xeroAccountCode: "510", ruleId: "dept-kind" });
    expect(mapReceiptToXero({ departmentId: "d2", purchaseKind: "Fuel", vendor: "Engen" }, data)).toMatchObject({ xeroAccountCode: "500", ruleId: "global-kind" });
  });

  it("falls back to keyword match on active expense accounts and department tracking", () => {
    const m = mapReceiptToXero({ departmentId: "d1", purchaseKind: "Groceries", vendor: "Checkers" }, data);
    expect(m).toMatchObject({ xeroAccountCode: "600", mappingSource: "keyword", xeroTaxType: "INPUT2", xeroTrackingOption: "Prayer & Worship" });
  });

  it("returns none when nothing matches", () => {
    const m = mapReceiptToXero({ departmentId: "dX", purchaseKind: "Stationery" }, data);
    expect(m.mappingSource).toBe("none");
    expect(m.storedMappingSource).toBeNull();
  });

  it("maps tracking by Hub-owned department_id before name", () => {
    expect(trackingForDepartment(data.tracking, "d1", "Media")?.option_name).toBe("Prayer & Worship");
    expect(trackingForDepartment(data.tracking, null, "media")?.option_name).toBe("Media");
  });
});
