import { describe, expect, it } from "vitest";
import { budgetTotals, lineToDto, parseBudgetBody, parseLineBody } from "./_lib";
import { parseCardBody } from "@/app/api/finance/payment-cards/_lib";
import { parseRuleBody } from "@/app/api/finance/xero/rules/_lib";

describe("budget validation", () => {
  it("accepts a valid budget and rejects bad years and period types", () => {
    expect(parseBudgetBody({ name: " 2027 Ministry ", fiscalYear: 2027, periodType: "annual" }, false)).toEqual({ ok: true, data: { name: "2027 Ministry", fiscal_year: 2027, period_type: "annual" } });
    expect(parseBudgetBody({ name: "x", fiscalYear: 2019, periodType: "annual" }, false).ok).toBe(false);
    expect(parseBudgetBody({ name: "x", fiscalYear: 2027, periodType: "weekly" }, false).ok).toBe(false);
    expect(parseBudgetBody({ status: "archived" }, true).ok).toBe(false);
    expect(parseBudgetBody({}, true).ok).toBe(false);
  });
  it("validates lines", () => {
    expect(parseLineBody({ name: "Fuel" }, false)).toEqual({ ok: true, data: { name: "Fuel", planned_cents: 0 } });
    expect(parseLineBody({ name: "Fuel", plannedCents: -1 }, false).ok).toBe(false);
    expect(parseLineBody({ plannedCents: 12.5 }, true).ok).toBe(false);
    expect(parseLineBody({ xeroAccountCode: "400", isActive: false }, true)).toEqual({ ok: true, data: { xero_account_code: "400", is_active: false } });
  });
  it("maps live actuals onto lines and totals them", () => {
    const line = { id: "l1", budget_id: "b1", department_id: "d1", name: "Fuel", category: null, planned_cents: 10000, xero_account_code: null, xero_tracking_option: null, sort_order: 0, is_active: true, created_at: null, updated_at: null };
    const dto = lineToDto(line, { budget_line_id: "l1", planned_cents: 10000, approved_cents: 3000, pending_cents: 2000, remaining_cents: 7000, remaining_after_pending_cents: 5000, receipt_count: 2 });
    expect(dto).toMatchObject({ plannedCents: 10000, approvedCents: 3000, pendingCents: 2000, remainingCents: 7000, remainingAfterPendingCents: 5000 });
    expect(budgetTotals([dto, lineToDto({ ...line, id: "l2", planned_cents: 5000 })])).toMatchObject({ plannedCents: 15000, approvedCents: 3000, pendingCents: 2000, remainingCents: 12000 });
  });
});

describe("card and rule validation", () => {
  it("checks card last4", () => {
    expect(parseCardBody({ label: "Base Visa", last4: "1234" }, false).ok).toBe(true);
    expect(parseCardBody({ label: "Base Visa", last4: "12a4" }, false).ok).toBe(false);
    expect(parseCardBody({}, true).ok).toBe(false);
  });
  it("checks rules", () => {
    expect(parseRuleBody({ purchaseKind: "Fuel", xeroAccountCode: "400", merchantPattern: "Engen" }, false).ok).toBe(true);
    expect(parseRuleBody({ purchaseKind: "Fuel" }, false).ok).toBe(false);
    expect(parseRuleBody({ confidence: 1.5 }, true).ok).toBe(false);
  });
});
