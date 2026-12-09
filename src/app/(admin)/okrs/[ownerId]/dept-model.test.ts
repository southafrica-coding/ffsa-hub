import { describe, expect, it } from "vitest";

import type { OkrKeyResult, OkrObjective } from "@/types/okrs";
import {
  ago,
  applyOverride,
  carriedValue,
  checkinDue,
  checkinQueue,
  countByStatus,
  deptColourKey,
  deptKindLine,
  failureFromStatus,
  failureMessage,
  filterCounts,
  flattenKrs,
  freshness,
  isDue,
  krCode,
  lastDepartmentUpdate,
  leaderNames,
  matchesFilter,
  minutesLeft,
  movedUp,
  orderObjectives,
  parseMetricInput,
  shortDate,
  shortName,
  splitObjectiveTitle,
  summariseRun,
} from "./dept-model";

const NOW = new Date("2026-11-30T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

function kr(id: string, over: Partial<OkrKeyResult> = {}): OkrKeyResult {
  return {
    id,
    objective_id: "o1",
    position: 1,
    label: null,
    description: `Key result ${id}`,
    notes: null,
    timeline: null,
    owner_note: null,
    metric_unit: null,
    metric_start: null,
    metric_target: null,
    current_status: "in_progress",
    current_value: null,
    last_checkin_at: daysAgo(3),
    ...over,
  };
}

function obj(id: string, position: number, title: string, krs: OkrKeyResult[], description: string | null = null): OkrObjective {
  return {
    id,
    cycle_id: "c",
    scope: "ministry",
    staff_ministry_id: "m",
    okr_team_id: null,
    subcategory_id: null,
    owner_user_id: null,
    position,
    title,
    description,
    notes: null,
    owner_note: null,
    timeline: null,
    is_archived: false,
    okr_key_results: krs,
  };
}

describe("department identity", () => {
  it("colours by cluster and falls back to neutral", () => {
    expect(deptColourKey("outward")).toBe("outward");
    expect(deptColourKey("parttime")).toBe("neutral");
    expect(deptColourKey(null)).toBe("neutral");
  });
  it("describes the department, or a team", () => {
    expect(deptKindLine("ministry", "outward")).toBe("Department · Outward mission");
    expect(deptKindLine("ministry", null)).toBe("Department");
    expect(deptKindLine("team", "outward")).toBe("OKR team");
  });
  it("lists active leaders, point leaders first, and drops unresolved names", () => {
    const rows = [
      { user_id: "a", member_role: "leader", is_point_leader: false, status: "active" },
      { user_id: "b", member_role: "member", is_point_leader: false, status: "active" },
      { user_id: "c", member_role: "leader", is_point_leader: true, status: "active" },
      { user_id: "d", member_role: "leader", is_point_leader: false, status: "inactive" },
      { user_id: "e", member_role: "leader", is_point_leader: false, status: "active" },
    ];
    expect(leaderNames(rows, { a: "Anna K", b: "Ben M", c: "Pieter V", d: "Dee R" })).toEqual(["Pieter V", "Anna K"]);
  });
  it("shortens names for the audit line", () => {
    expect(shortName("Anna Kruger")).toBe("Anna K");
    expect(shortName("Pieter van der Merwe")).toBe("Pieter M");
    expect(shortName("Cher")).toBe("Cher");
    expect(shortName("Unknown")).toBeNull();
    expect(shortName(null)).toBeNull();
  });
});

describe("objectives", () => {
  it("splits 'Title : statement' and otherwise uses the description", () => {
    expect(splitObjectiveTitle("Local impact : All things that 1040 builds", null)).toEqual({
      short: "Local impact",
      statement: "All things that 1040 builds",
    });
    expect(splitObjectiveTitle("Multiply", "Establish a centre.")).toEqual({ short: "Multiply", statement: "Establish a centre." });
    expect(splitObjectiveTitle("Ratio 3:1 rule", null)).toEqual({ short: "Ratio 3:1 rule", statement: null });
  });
  it("codes key results by position, not the stored label", () => {
    const ordered = orderObjectives([
      obj("o2", 2, "Second", [kr("b2", { position: 2, label: "KR 9.9" }), kr("b1", { position: 1 })]),
      obj("o1", 1, "First", [kr("a1")]),
    ]);
    expect(flattenKrs(ordered).map((f) => [f.kr.id, f.code])).toEqual([
      ["a1", "1.1"],
      ["b1", "2.1"],
      ["b2", "2.2"],
    ]);
    expect(krCode(2, 0)).toBe("3.1");
  });
});

describe("time", () => {
  it("knows never, stale and fresh", () => {
    expect(freshness(null, NOW)).toBe("never");
    expect(freshness(daysAgo(31), NOW)).toBe("stale");
    expect(freshness(daysAgo(29), NOW)).toBe("fresh");
    expect(freshness("garbage", NOW)).toBe("never");
  });
  it("says how long ago in plain words", () => {
    expect(ago(daysAgo(0), NOW)).toBe("today");
    expect(ago(daysAgo(1), NOW)).toBe("yesterday");
    expect(ago(daysAgo(5), NOW)).toBe("5 days ago");
    expect(ago(daysAgo(43), NOW)).toBe("6 weeks ago");
    expect(ago(daysAgo(43), NOW, true)).toBe("6 wks ago");
    expect(ago(daysAgo(120), NOW)).toBe("4 months ago");
    expect(ago(daysAgo(800), NOW)).toBe("2 years ago");
  });
  it("formats dates in SAST and adds the year only when it differs", () => {
    expect(shortDate("2026-10-18T22:30:00Z", NOW)).toBe("19 Oct");
    expect(shortDate("2025-03-02", NOW)).toBe("2 Mar 2025");
    expect(shortDate("nope", NOW)).toBe("—");
  });
  it("finds the department's latest update", () => {
    expect(lastDepartmentUpdate([kr("a", { last_checkin_at: null })])).toBeNull();
    expect(lastDepartmentUpdate([kr("a", { last_checkin_at: daysAgo(9) }), kr("b", { last_checkin_at: daysAgo(2) })])).toBe(daysAgo(2));
  });
});

describe("health and filters", () => {
  const krs = [
    kr("a", { current_status: "complete", last_checkin_at: daysAgo(50) }),
    kr("b", { current_status: "stuck", last_checkin_at: daysAgo(50) }),
    kr("c", { current_status: "not_started", last_checkin_at: null, description: "Plant ten small groups" }),
    kr("d", { current_status: "in_progress", last_checkin_at: daysAgo(2) }),
  ];
  it("counts statuses", () => {
    expect(countByStatus(krs)).toEqual({ complete: 1, moving_forward: 0, in_progress: 1, not_started: 1, stuck: 1 });
  });
  it("treats due as not complete and not fresh", () => {
    expect(isDue(krs[0], NOW)).toBe(false);
    expect(isDue(krs[1], NOW)).toBe(true);
    expect(isDue(krs[2], NOW)).toBe(true);
    expect(isDue(krs[3], NOW)).toBe(false);
    expect(filterCounts(krs, NOW)).toMatchObject({ all: 4, never: 1, due: 2, stuck: 1, complete: 1 });
  });
  it("filters and searches", () => {
    expect(krs.filter((k) => matchesFilter(k, "never", "", NOW)).map((k) => k.id)).toEqual(["c"]);
    expect(krs.filter((k) => matchesFilter(k, "stuck", "", NOW)).map((k) => k.id)).toEqual(["b"]);
    expect(krs.filter((k) => matchesFilter(k, "all", "small GROUPS", NOW)).map((k) => k.id)).toEqual(["c"]);
    expect(matchesFilter(krs[3], "all", "2.", NOW, "2.4")).toBe(true);
  });
  it("nudges when the department has gone quiet", () => {
    expect(checkinDue([], NOW)).toBe(false);
    expect(checkinDue(krs, NOW)).toBe(true);
    expect(checkinDue([kr("x", { last_checkin_at: daysAgo(2) })], NOW)).toBe(false);
    expect(checkinDue([kr("x", { last_checkin_at: daysAgo(40), current_status: "complete" })], NOW)).toBe(true);
  });
});

describe("guided check-in", () => {
  it("orders stuck, never, then oldest first", () => {
    const ordered = orderObjectives([
      obj("o1", 1, "One", [
        kr("fresh", { position: 1, last_checkin_at: daysAgo(3) }),
        kr("old", { position: 2, last_checkin_at: daysAgo(90) }),
        kr("never", { position: 3, last_checkin_at: null, current_status: "not_started" }),
        kr("stuck", { position: 4, current_status: "stuck", last_checkin_at: daysAgo(1) }),
        kr("older", { position: 5, last_checkin_at: daysAgo(120) }),
      ]),
    ]);
    const q = checkinQueue(flattenKrs(ordered), NOW);
    expect(q.map((x) => [x.item.kr.id, x.group])).toEqual([
      ["stuck", "stuck"],
      ["never", "never"],
      ["older", "stale"],
      ["old", "stale"],
      ["fresh", "recent"],
    ]);
  });
  it("estimates minutes left", () => {
    expect(minutesLeft(0)).toBe(0);
    expect(minutesLeft(1)).toBe(1);
    expect(minutesLeft(28)).toBe(5);
  });
  it("knows what counts as moving up", () => {
    expect(movedUp("stuck", "moving_forward")).toBe(true);
    expect(movedUp("not_started", "in_progress")).toBe(true);
    expect(movedUp("in_progress", "stuck")).toBe(false);
    expect(movedUp("complete", "complete")).toBe(false);
  });
  it("summarises a run", () => {
    const sum = summariseRun([
      { krId: "a", code: "4.1", text: "A", from: "stuck", to: "moving_forward" },
      { krId: "b", code: "4.4", text: "B", from: "stuck", to: "stuck" },
      { krId: "c", code: "1.7", text: "C", from: "not_started", to: "in_progress" },
    ]);
    expect(sum).toMatchObject({ reviewed: 3, movedUp: 2, stillStuck: 1 });
    expect(sum.moves.map((m) => m.krId)).toEqual(["a", "c"]);
  });
});

describe("errors map by status, never by server text", () => {
  it("maps statuses to kinds", () => {
    expect(failureFromStatus(null)).toBe("network");
    expect(failureFromStatus(401)).toBe("auth");
    expect(failureFromStatus(403)).toBe("forbidden");
    expect(failureFromStatus(404)).toBe("missing");
    expect(failureFromStatus(400)).toBe("invalid");
    expect(failureFromStatus(500)).toBe("server");
  });
  it("has a sentence for each", () => {
    expect(failureMessage("forbidden")).toBe("Only this department's leaders can post updates here.");
    expect(failureMessage("forbidden", "that objective")).toBe("Only this department's leaders and admins can change that objective.");
    expect(failureMessage("network")).toMatch(/^You look offline\. That update hasn't been posted yet\.$/);
  });
});

describe("tracked figures", () => {
  it("carries the current figure when none is typed", () => {
    expect(carriedValue(null, 9)).toBe(9);
    expect(carriedValue(14, 9)).toBe(14);
    expect(carriedValue(0, 9)).toBe(0);
    expect(carriedValue(null, null)).toBeNull();
  });
  it("the instant update keeps the figure", () => {
    const base = kr("a", { metric_start: 0, metric_target: 25, current_value: 9, last_checkin_at: daysAgo(40) });
    expect(applyOverride(base, { status: "moving_forward", value: 9, at: NOW.toISOString() }).current_value).toBe(9);
    expect(applyOverride(base, { status: "moving_forward", value: null, at: NOW.toISOString() }).current_value).toBe(9);
    expect(applyOverride(base, { status: "moving_forward", value: 14, at: NOW.toISOString() })).toMatchObject({
      current_value: 14,
      current_status: "moving_forward",
    });
    // The server's newer copy wins.
    const newer = { ...base, last_checkin_at: daysAgo(-1), current_value: 20 };
    expect(applyOverride(newer, { status: "stuck", value: 9, at: NOW.toISOString() }).current_value).toBe(20);
  });
});

describe("parseMetricInput", () => {
  it("accepts blanks, numbers and comma decimals", () => {
    expect(parseMetricInput("")).toEqual({ ok: true, value: null });
    expect(parseMetricInput(" 14 ")).toEqual({ ok: true, value: 14 });
    expect(parseMetricInput("2,5")).toEqual({ ok: true, value: 2.5 });
    expect(parseMetricInput("1 200")).toEqual({ ok: true, value: 1200 });
    expect(parseMetricInput("lots")).toEqual({ ok: false });
  });
});
