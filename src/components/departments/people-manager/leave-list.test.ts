import { describe, expect, it } from "vitest";
import { leaveTypeLabel, pickRecentLeaveRequests, type LeaveRequestRow } from "./leave-list";

const TODAY = "2026-12-23";

function row(id: string, over: Partial<LeaveRequestRow>): LeaveRequestRow {
  return { id, status: "approved", start_date: "2026-06-01", end_date: "2026-06-02", created_at: "2026-05-01T08:00:00Z", type: { label: "Annual leave" }, ...over };
}

describe("leave-list", () => {
  it("reads the leave type from the API's type field (M1)", () => {
    expect(leaveTypeLabel({ type: { label: "Sick leave" } })).toBe("Sick leave");
    expect(leaveTypeLabel({ type: null })).toBe("Time off");
    expect(leaveTypeLabel({ type: { label: "  " } })).toBe("Time off");
    expect(leaveTypeLabel({})).toBe("Time off");
  });

  it("keeps the newest and upcoming requests from an ascending list before limiting (M2)", () => {
    // scope=mine arrives ordered by start_date ascending.
    const rows = [
      row("old-1", { start_date: "2026-01-05", end_date: "2026-01-06" }),
      row("old-2", { start_date: "2026-02-05", end_date: "2026-02-06" }),
      row("old-3", { start_date: "2026-03-05", end_date: "2026-03-06" }),
      row("old-4", { start_date: "2026-04-05", end_date: "2026-04-06" }),
      row("old-5", { start_date: "2026-05-05", end_date: "2026-05-06" }),
      row("soon", { status: "approved", start_date: "2027-01-10", end_date: "2027-01-12" }),
      row("pending", { status: "pending", start_date: "2026-12-24", end_date: "2026-12-28" }),
    ];
    expect(pickRecentLeaveRequests(rows, TODAY, 3).map((r) => r.id)).toEqual(["pending", "soon"]);
  });

  it("drops cancelled requests, past declined requests, and approved leave that already ended (M2)", () => {
    const rows = [
      row("cancelled", { status: "cancelled", start_date: "2027-02-01", end_date: "2027-02-02" }),
      row("declined-past", { status: "declined", start_date: "2026-03-01", end_date: "2026-03-02" }),
      row("approved-past", { status: "approved", start_date: "2026-03-01", end_date: "2026-03-02" }),
      row("declined-future", { status: "declined", start_date: "2027-03-01", end_date: "2027-03-02" }),
      row("approved-now", { status: "approved", start_date: "2026-12-22", end_date: "2026-12-24" }),
    ];
    expect(pickRecentLeaveRequests(rows, TODAY, 10).map((r) => r.id)).toEqual(["declined-future", "approved-now"]);
  });

  it("sorts across departments together, so a later department's newer request is not lost (M2)", () => {
    const deptA = [row("a-old", { status: "pending", start_date: "2026-12-24", end_date: "2026-12-24" })];
    const deptE = [row("e-new", { status: "pending", start_date: "2027-02-01", end_date: "2027-02-01" })];
    expect(pickRecentLeaveRequests([...deptA, ...deptE], TODAY, 1).map((r) => r.id)).toEqual(["e-new"]);
  });
});
