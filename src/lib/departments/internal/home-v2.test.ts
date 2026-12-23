import { describe, expect, it } from "vitest";
import { createDeskDb } from "../testing-desk-db";
import { loadL10Rocks, loadPendingCounts, mergeRocks, withHomeV2 } from "./home-v2";
import { currentQuarter } from "../quarter";
import type { DepartmentHome, Rock } from "../ui-contract";

const MEDIA = "11111111-1111-4111-8111-111111111111";
const Q = currentQuarter();

function db() {
  return createDeskDb({
    staff_ministries: [{ id: MEDIA, slug: "media", name: "Media" }],
    l10_teams: [
      { id: "t1", department_id: MEDIA, slug: "design", is_active: true },
      { id: "t2", department_id: MEDIA, slug: "old", is_active: false },
    ],
    rocks: [
      { id: "r-team", team_id: "t1", staff_ministry_id: MEDIA, quarter: Q, title: "Brand refresh", owner_user_id: "u1", status: "off_track", due_on: "2026-12-31" },
      { id: "r-inactive", team_id: "t2", staff_ministry_id: MEDIA, quarter: Q, title: "Old team rock", owner_user_id: null, status: "on_track", due_on: null },
      { id: "r-dept", team_id: null, staff_ministry_id: MEDIA, quarter: Q, title: "Dept rock", owner_user_id: null, status: "on_track", due_on: null },
      { id: "r-old", team_id: "t1", staff_ministry_id: MEDIA, quarter: "2000-Q1", title: "Old quarter", owner_user_id: null, status: "done", due_on: null },
    ],
    users: [{ id: "u1", first_name: "Lebo", last_name: "D", preferred_name: null, display_name: null, email: null, job_title: null }],
    leave_requests: [
      { id: "l1", department_id: MEDIA, status: "pending" },
      { id: "l2", department_id: MEDIA, status: "approved" },
    ],
    department_requests: [
      { id: "d1", department_id: MEDIA, status: "triage" },
      { id: "d2", department_id: MEDIA, status: "in_progress" },
      { id: "d3", department_id: MEDIA, status: "done" },
    ],
    l10_issues: [
      { id: "i1", team_id: "t1", status: "identified" },
      { id: "i2", team_id: "t1", status: "solved" },
      { id: "i3", team_id: "t2", status: "discussed" },
    ],
  });
}

function home(detail = true): DepartmentHome {
  const access = { canSeeDepartmentDetail: detail, canSeeBudget: true, canEditBudget: false, canEditRocks: false, canSeePeopleEmails: false };
  return {
    department: { slug: "media", name: "Media", cluster: null, parentSlug: null, parentName: null, purpose: null, memberCount: 2, active: true, budgetOnly: !detail, viewerMembership: "member", access },
    access,
    viewerMemberships: [],
    people: detail ? [] : null,
    okrs: null,
    rocks: detail ? [{ id: "r-dept", departmentSlug: "media", title: "Dept rock", owner: "", status: "on_track", dueOn: null, quarter: Q }] : null,
    budget: null,
    servicesRun: null,
    subMinistries: null,
  };
}

describe("department home v2", () => {
  it("loads live L10 team rocks for active teams this quarter", async () => {
    const rocks = await loadL10Rocks(db().client(null), { id: MEDIA, slug: "media" }, Q);
    expect(rocks).toEqual([
      { id: "r-team", departmentSlug: "media", title: "Brand refresh", owner: "Lebo D", status: "off_track", dueOn: "2026-12-31", quarter: Q },
    ]);
  });

  it("returns no L10 rocks when the department has no L10 team or the table is missing", async () => {
    const d = db();
    d.tables.l10_teams = [];
    expect(await loadL10Rocks(d.client(null), { id: MEDIA, slug: "media" }, Q)).toEqual([]);
    const e = db();
    e.missing.add("l10_teams");
    expect(await loadL10Rocks(e.client(null), { id: MEDIA, slug: "media" }, Q)).toEqual([]);
  });

  it("counts open leave, requests and issues", async () => {
    expect(await loadPendingCounts(db().client(null), MEDIA)).toEqual({ leave: 1, requests: 2, issues: 1 });
  });

  it("counts 0 when department_requests is not live yet", async () => {
    const d = db();
    d.missing.add("department_requests");
    expect(await loadPendingCounts(d.client(null), MEDIA)).toEqual({ leave: 1, requests: 0, issues: 1 });
  });

  it("adds L10 rocks and pendingCounts to a detail home", async () => {
    const result = await withHomeV2(db().client(null), { kind: "ok", data: home() });
    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.data.rocks?.map((r) => r.id)).toEqual(["r-team", "r-dept"]);
    expect(result.data.pendingCounts).toEqual({ leave: 1, requests: 2, issues: 1 });
    expect(result.data.viewerContext).toBeNull();
  });

  it("leaves budget-only homes without counts or rocks", async () => {
    const result = await withHomeV2(db().client(null), { kind: "ok", data: home(false) });
    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.data.pendingCounts).toBeNull();
    expect(result.data.rocks).toBeNull();
  });

  it("passes failures through", async () => {
    expect(await withHomeV2(db().client(null), { kind: "not_found" })).toEqual({ kind: "not_found" });
  });

  it("merges without duplicates, sorted by title", () => {
    const a: Rock = { id: "1", departmentSlug: "m", title: "B", owner: "", status: "done", dueOn: null, quarter: Q };
    const b: Rock = { ...a, id: "2", title: "A" };
    expect(mergeRocks([a], [b, a]).map((r) => r.id)).toEqual(["2", "1"]);
  });
});
