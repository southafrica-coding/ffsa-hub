import { describe, expect, it } from "vitest";
import { createFakeBillingDb } from "@/lib/testing/fake-billing-db";
import { hasHeldScheduleCharge, legacyFeeInvoiceBlockedReason, loadLegacyFeeInvoiceBlock } from "./legacy-fee-invoice";

describe("legacyFeeInvoiceBlockedReason", () => {
  it("a new-flow school (billing_mode = hub_scheduled) is blocked", () => {
    expect(legacyFeeInvoiceBlockedReason({ billing_mode: "hub_scheduled" })).toMatch(/billing schedule/);
  });

  it("an external school is unchanged: the old path may invoice", () => {
    expect(legacyFeeInvoiceBlockedReason({ billing_mode: "external" })).toBeNull();
    expect(legacyFeeInvoiceBlockedReason({ billing_mode: null })).toBeNull();
  });

  it("a held charge is blocked, whatever the school's mode", () => {
    expect(legacyFeeInvoiceBlockedReason({ billing_mode: "external" }, { onHold: true })).toMatch(/on hold/);
    expect(legacyFeeInvoiceBlockedReason({ billing_mode: "hub_scheduled" }, { onHold: true })).toMatch(/on hold/);
  });

  it("a school we can't load is refused, rather than invoiced by guesswork", () => {
    expect(legacyFeeInvoiceBlockedReason(null)).toMatch(/not found/);
  });
});

describe("loadLegacyFeeInvoiceBlock / hasHeldScheduleCharge", () => {
  const seed = (mode: string, hold: boolean) =>
    createFakeBillingDb({
      programs: [{ id: "prog", billing_mode: mode }],
      student_billing_plans: [{ id: "plan-1", program_id: "prog", enrollment_id: "e1", user_id: "stu" }],
      student_billing_schedule: [{ id: "c1", plan_id: "plan-1", status: "scheduled", on_hold: hold }],
    });

  it("external school, no hold: allowed", async () => {
    expect(await loadLegacyFeeInvoiceBlock(seed("external", false), { programId: "prog", enrollmentId: "e1" })).toBeNull();
  });

  it("new-flow school: blocked even with no hold", async () => {
    expect(await loadLegacyFeeInvoiceBlock(seed("hub_scheduled", false), { programId: "prog", enrollmentId: "e1" })).toMatch(
      /billing schedule/
    );
  });

  it("a held charge is blocked (even at an external school)", async () => {
    const db = seed("external", true);
    expect(await hasHeldScheduleCharge(db, { programId: "prog", enrollmentId: "e1" })).toBe(true);
    expect(await loadLegacyFeeInvoiceBlock(db, { programId: "prog", enrollmentId: "e1" })).toMatch(/on hold/);
  });
});
