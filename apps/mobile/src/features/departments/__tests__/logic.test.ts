import type { DepartmentHome } from "../api";
import { departmentShareMessage, hasNoRocksYet, isBudgetOnlyView, isSlug, sortDepartments, wantsWeeklyMeeting } from "../logic";

const home = (rocks: DepartmentHome["rocks"]): DepartmentHome => ({
  department: {
    slug: "media",
    name: "Media",
    cluster: "backbone",
    parentSlug: null,
    parentName: null,
    purpose: "Tell the story",
    memberCount: 2,
    active: true,
    budgetOnly: false,
    access: {
      canSeeDepartmentDetail: true,
      canSeeBudget: false,
      canEditBudget: false,
      canEditRocks: false,
      canSeePeopleEmails: false,
    },
  },
  access: {
    canSeeDepartmentDetail: true,
    canSeeBudget: false,
    canEditBudget: false,
    canEditRocks: false,
    canSeePeopleEmails: false,
  },
  people: [],
  okrs: null,
  rocks,
  budget: null,
});

describe("departments logic", () => {
  it("accepts a slug and rejects a path", () => {
    expect(isSlug("media")).toBe(true);
    expect(isSlug("../x")).toBe(false);
  });

  it("treats null or empty rocks as none yet", () => {
    expect(hasNoRocksYet(home(null))).toBe(true);
    expect(hasNoRocksYet(home([]))).toBe(true);
    expect(hasNoRocksYet(home([{ id: "r1", departmentSlug: "media", title: "A", owner: "", status: "on_track", dueOn: null, quarter: "2026-Q4" }]))).toBe(false);
  });

  it("sorts by cluster then name", () => {
    const rows = sortDepartments([
      { ...home([]).department, slug: "b", name: "Beta", cluster: "outward" },
      { ...home([]).department, slug: "a", name: "Alpha", cluster: "leadership" },
    ]);
    expect(rows.map((r) => r.slug)).toEqual(["a", "b"]);
  });

  it("share text names the fallback when there are no quarterly goals", () => {
    expect(departmentShareMessage(home([]))).toMatch(/No quarterly goals yet/);
  });

  it("treats budgetOnly as a budget view", () => {
    const row = home([]);
    expect(isBudgetOnlyView({ ...row, department: { ...row.department, budgetOnly: true } })).toBe(true);
    expect(isBudgetOnlyView(row)).toBe(false);
  });

  it("keeps a weekly-meeting sub-path", () => {
    expect(wantsWeeklyMeeting(["l10"])).toBe(true);
    expect(wantsWeeklyMeeting(["rocks"])).toBe(false);
  });
});
