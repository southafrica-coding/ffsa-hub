import { describe, expect, it } from "vitest";
import type { DepartmentSummary } from "@/lib/departments/ui-contract";
import { filterAndPartitionDepartments, plainClusterLabel, primaryLeaveDepartment } from "./department-helpers";

const baseAccess = {
  canSeeDepartmentDetail: true,
  canSeeBudget: false,
  canEditBudget: false,
  canEditRocks: false,
  canSeePeopleEmails: false,
};

function makeDept(overrides: Partial<DepartmentSummary>): DepartmentSummary {
  return {
    slug: "ops",
    name: "Operations",
    cluster: "backbone",
    parentSlug: null,
    parentName: null,
    purpose: "Runs base facilities",
    memberCount: 5,
    active: true,
    budgetOnly: false,
    viewerMembership: "none",
    access: baseAccess,
    ...overrides,
  };
}

describe("department-helpers", () => {
  it("pins the viewer's own departments first and keeps others secondary", () => {
    const depts = [
      makeDept({ slug: "finance", name: "Finances & Legal", viewerMembership: "none" }),
      makeDept({ slug: "worship", name: "Prayer & Worship", cluster: "inward", viewerMembership: "leader" }),
      makeDept({ slug: "outreach", name: "Missions", cluster: "outward", viewerMembership: "member" }),
    ];
    const result = filterAndPartitionDepartments(depts, { query: "", cluster: "all" });
    expect(result.mine.map((d) => d.slug)).toEqual(["worship", "outreach"]);
    expect(result.others.map((d) => d.slug)).toEqual(["finance"]);
    expect(result.totalMatched).toBe(3);
  });

  it("filters by plain-English area label and search query", () => {
    const depts = [
      makeDept({ slug: "worship", name: "Prayer & Worship", cluster: "inward", viewerMembership: "leader" }),
      makeDept({ slug: "finance", name: "Finances & Legal", cluster: "backbone", viewerMembership: "none" }),
    ];
    const byCluster = filterAndPartitionDepartments(depts, { query: "", cluster: "inward" });
    expect(byCluster.mine.map((d) => d.slug)).toEqual(["worship"]);
    expect(byCluster.others).toHaveLength(0);

    const byQuery = filterAndPartitionDepartments(depts, { query: "base operations", cluster: "all" });
    expect(byQuery.others.map((d) => d.slug)).toEqual(["finance"]);
  });

  it("returns plain-English area labels", () => {
    expect(plainClusterLabel("inward")).toBe("Campus & Community");
    expect(plainClusterLabel("outward")).toBe("Missions & Outreach");
    expect(plainClusterLabel("backbone")).toBe("Base Operations");
    expect(plainClusterLabel("alongside")).toBe("Partner Ministries");
    expect(plainClusterLabel(null)).toBe("Ministry");
  });

  it("never falls back to a budget-only membership for time-off requests (S6)", () => {
    const depts = [makeDept({ slug: "finance", budgetOnly: true, viewerMembership: "member" })];
    expect(primaryLeaveDepartment(depts)).toBeNull();
  });

  it("prefers a non-budget-only home department for time-off requests", () => {
    const depts = [
      makeDept({ slug: "finance", budgetOnly: true, viewerMembership: "member" }),
      makeDept({ slug: "worship", budgetOnly: false, viewerMembership: "leader" }),
    ];
    expect(primaryLeaveDepartment(depts)?.slug).toBe("worship");
    expect(primaryLeaveDepartment([makeDept({ viewerMembership: "none" })])).toBeNull();
  });
});
