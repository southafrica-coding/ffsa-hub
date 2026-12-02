import { describe, expect, it } from "vitest";
import { buildUnits, isClaimFresh, referenceFor, type ApproveCharge } from "./approve-email";

const c = (id: string, extra: Partial<ApproveCharge> = {}, name = "Zed"): ApproveCharge => ({
  id,
  plan_id: "abcdef12-rest",
  status: "needs_decision",
  label: "Deposit",
  amount_zar: 15000,
  due_date: "2027-01-04",
  xero_item_code: "FFXYL2027-DEP-A",
  xero_invoice_id: null,
  xero_invoice_number: null,
  on_hold: false,
  approval_claimed_at: null,
  plan: { id: "abcdef12-rest", program_id: "p", xero_region: "za", user: { id: "u", email: "e@example.test", first_name: name, last_name: "T", nationality: null } },
  ...extra,
});

describe("buildUnits", () => {
  it("one invoice per held charge, drafts whole, ordered by student", () => {
    const { units, rejected } = buildUnits([
      c("h1", {}, "Zed"),
      c("d1", { status: "generated", xero_invoice_id: "x1" }, "Amy"),
      c("s1", { status: "sent", xero_invoice_id: "x2" }),
      c("o1", { on_hold: true }),
      c("sc", { status: "scheduled" }),
    ]);
    expect(units.map((u) => [u.kind, u.studentName])).toEqual([
      ["draft", "Amy T"],
      ["held", "Zed T"],
    ]);
    expect(rejected.map((r) => r.chargeId).sort()).toEqual(["o1", "s1", "sc"]);
  });

  it("a draft whose sibling line is on hold or already sent is refused as a whole", () => {
    const pick = c("d1", { status: "generated", xero_invoice_id: "x1" });
    const held = c("d2", { status: "generated", xero_invoice_id: "x1", on_hold: true });
    expect(buildUnits([pick], [pick, held]).units).toEqual([]);
    const sent = c("d3", { status: "sent", xero_invoice_id: "x1" });
    expect(buildUnits([pick], [pick, sent]).rejected[0].reason).toMatch(/already sent or paid/);
  });

  it("reference is the invoice run's FFSA-<plan8>-<due date>", () => {
    expect(referenceFor("abcdef12-rest", "2027-01-04")).toBe("FFSA-abcdef12-2027-01-04");
    expect(buildUnits([c("h")]).units[0].reference).toBe("FFSA-abcdef12-2027-01-04");
  });
});

describe("isClaimFresh", () => {
  const now = Date.parse("2026-12-02T10:00:00Z");
  it("fresh under 10 minutes, stale after", () => {
    expect(isClaimFresh(null, now)).toBe(false);
    expect(isClaimFresh("2026-12-02T09:55:00Z", now)).toBe(true);
    expect(isClaimFresh("2026-12-02T09:49:59Z", now)).toBe(false);
  });
});
