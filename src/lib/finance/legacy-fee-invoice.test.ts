import { describe, expect, it } from "vitest";
import { legacyFeeInvoiceBlockedReason } from "./legacy-fee-invoice";

describe("legacyFeeInvoiceBlockedReason", () => {
  it("blocks every school: the schedule invoices hub_scheduled ones, external ones are never invoiced", () => {
    expect(legacyFeeInvoiceBlockedReason({ billing_mode: "hub_scheduled" })).toMatch(/billing schedule/);
    expect(legacyFeeInvoiceBlockedReason({ billing_mode: "external" })).toMatch(/outside the Hub/);
    expect(legacyFeeInvoiceBlockedReason(null)).toMatch(/not found/);
    expect(legacyFeeInvoiceBlockedReason({ billing_mode: null })).toBeTruthy();
  });
});
