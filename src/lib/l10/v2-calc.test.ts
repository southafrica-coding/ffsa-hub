import { describe, expect, it } from "vitest";
import {
  decodeCursor,
  encodeCursor,
  meanRating,
  milestoneProgress,
  percent,
  scorecardStatus,
  scorecardTrend,
  toNumber,
} from "./v2-calc";
import { currentScorecardWeek, mondayOnOrBefore, rollingWeeks, sastDate } from "./weeks";
import { todosForMeeting } from "./meeting-history";
import { isMissingTable } from "./v2-db";
import {
  parseCascadingCreate,
  parseHistoryQuery,
  parseMilestoneCreate,
  parseMilestonePatch,
  parseScorecardQuery,
} from "./v2-validate";

describe("scorecard weeks", () => {
  it("uses the SAST Monday of the current week, even late Sunday UTC", () => {
    // Sunday 20 Dec 2026 23:30 UTC is Monday 21 Dec 01:30 in Johannesburg.
    expect(currentScorecardWeek(new Date("2026-12-20T23:30:00Z"))).toBe("2026-12-21");
    // Wednesday 23 Dec 2026 is in the week of Monday 21 Dec.
    expect(currentScorecardWeek(new Date("2026-12-23T10:00:00Z"))).toBe("2026-12-21");
    // Sunday 20 Dec 2026 12:00 UTC is still Sunday in Johannesburg.
    expect(currentScorecardWeek(new Date("2026-12-20T12:00:00Z"))).toBe("2026-12-14");
  });

  it("builds 13 rolling weeks, oldest first, ending at the given week", () => {
    const weeks = rollingWeeks("2026-12-21", 13);
    expect(weeks).toHaveLength(13);
    expect(weeks[0]).toBe("2026-09-28");
    expect(weeks[12]).toBe("2026-12-21");
    expect(rollingWeeks("2026-12-21", 1)).toEqual(["2026-12-21"]);
    expect(mondayOnOrBefore("2026-12-25")).toBe("2026-12-21");
    expect(mondayOnOrBefore("2026-12-21")).toBe("2026-12-21");
  });

  it("reads a timestamp's SAST date", () => {
    expect(sastDate("2026-12-21T22:30:00Z")).toBe("2026-12-22");
  });
});

describe("scorecard status and trend", () => {
  it("applies the goal direction", () => {
    expect(scorecardStatus(5, 4, "at_least")).toBe("on_track");
    expect(scorecardStatus(3, 4, "at_least")).toBe("off_track");
    expect(scorecardStatus(3, 4, "at_most")).toBe("on_track");
    expect(scorecardStatus(5, 4, "at_most")).toBe("off_track");
    expect(scorecardStatus(4, 4, "exactly")).toBe("on_track");
    expect(scorecardStatus(5, 4, "exactly")).toBe("off_track");
    expect(scorecardStatus(null, 4, "at_least")).toBe("missing");
    expect(scorecardStatus(5, null, "at_least")).toBe("no_goal");
  });

  it("compares the last two entered values, skipping gaps", () => {
    expect(scorecardTrend([1, null, 3, null])).toEqual({ trend: "up", change: 2 });
    expect(scorecardTrend([3, 2])).toEqual({ trend: "down", change: -1 });
    expect(scorecardTrend([2, 2])).toEqual({ trend: "flat", change: 0 });
    expect(scorecardTrend([null, 2])).toEqual({ trend: null, change: null });
  });

  it("reads numeric strings from PostgREST", () => {
    expect(toNumber("12.5")).toBe(12.5);
    expect(toNumber(null)).toBeNull();
    expect(toNumber("x")).toBeNull();
  });
});

describe("milestone completion", () => {
  it("counts done milestones", () => {
    expect(milestoneProgress([{ done: true }, { done: false }, { done: true }, { done: false }])).toEqual({
      completedCount: 2,
      totalCount: 4,
      percentComplete: 50,
    });
    expect(milestoneProgress([{ done: true }, { done: true }, { done: false }]).percentComplete).toBe(67);
    expect(milestoneProgress([])).toEqual({ completedCount: 0, totalCount: 0, percentComplete: 0 });
  });
});

describe("meeting stats", () => {
  it("averages ratings to one decimal and ignores unrated attendees", () => {
    expect(meanRating([8, 9, null, 10])).toEqual({ average: 9, count: 3 });
    expect(meanRating([7, 8])).toEqual({ average: 7.5, count: 2 });
    expect(meanRating([null])).toEqual({ average: null, count: 0 });
  });

  it("computes whole percentages, null when nothing to count", () => {
    expect(percent(2, 3)).toBe(67);
    expect(percent(0, 0)).toBeNull();
  });

  it("assigns to-dos to the meeting that created them, else by due date in the meeting's SAST days", () => {
    const m = { id: "m1", started_at: "2026-12-15T07:00:00Z", ended_at: "2026-12-15T08:30:00Z" };
    const todos = [
      { id: "a", source_meeting_id: "m1", due_on: "2026-12-30", done: true },
      { id: "b", source_meeting_id: "m2", due_on: "2026-12-15", done: false },
      { id: "c", source_meeting_id: null, due_on: "2026-12-15", done: true },
      { id: "d", source_meeting_id: null, due_on: "2026-12-16", done: false },
      { id: "e", source_meeting_id: null, due_on: null, done: false },
    ];
    expect(todosForMeeting(m, todos).map((t) => t.id)).toEqual(["a", "c"]);
  });

  it("round-trips history cursors and rejects junk", () => {
    const c = { endedAt: "2026-12-15T08:30:00+00:00", id: "00000000-0000-4000-8000-0000000000d1" };
    expect(decodeCursor(encodeCursor(c))).toEqual(c);
    expect(decodeCursor("not-a-cursor")).toBeNull();
    expect(decodeCursor(Buffer.from('["x","y"]').toString("base64url"))).toBeNull();
  });

  it("recognises a missing table", () => {
    expect(isMissingTable({ code: "42P01", message: 'relation "public.l10_rock_milestones" does not exist' })).toBe(true);
    expect(isMissingTable({ code: "PGRST205", message: "Could not find the table 'public.l10_cascading_messages' in the schema cache" })).toBe(true);
    expect(isMissingTable({ code: "42501", message: "permission denied" })).toBe(false);
    expect(isMissingTable(null)).toBe(false);
  });
});

describe("v2 request parsing", () => {
  const q = (s: string) => new URLSearchParams(s);

  it("defaults weeks to 13 and caps at 1..26", () => {
    expect(parseScorecardQuery(q(""))).toMatchObject({ ok: true, value: { weeks: 13, endWeek: null } });
    expect(parseScorecardQuery(q("weeks=26&end=2026-12-01"))).toMatchObject({ ok: true, value: { weeks: 26, endWeek: "2026-12-01" } });
    for (const bad of ["weeks=0", "weeks=27", "weeks=abc", "weeks=1.5", "end=2026-02-30"]) {
      expect(parseScorecardQuery(q(bad)).ok).toBe(false);
    }
  });

  it("validates milestone bodies", () => {
    expect(parseMilestoneCreate({ title: "  Book venue " })).toEqual({ ok: true, value: { title: "Book venue", due_on: null, done: false } });
    expect(parseMilestoneCreate({ title: "x", sort_order: 2 })).toMatchObject({ ok: true, value: { sort_order: 2 } });
    expect(parseMilestoneCreate({ title: "" }).ok).toBe(false);
    expect(parseMilestoneCreate({ title: "x", rock_id: "y" }).ok).toBe(false);
    expect(parseMilestonePatch({ done: true })).toEqual({ ok: true, value: { done: true } });
    expect(parseMilestonePatch({ due_on: null })).toEqual({ ok: true, value: { due_on: null } });
    expect(parseMilestonePatch({}).ok).toBe(false);
    expect(parseMilestonePatch({ done: "yes" }).ok).toBe(false);
  });

  it("accepts one cascading message or a batch, and null target for base-wide", () => {
    const d = "00000000-0000-4000-8000-0000000001a1";
    expect(parseCascadingCreate({ target_department_id: d, message: " Hi " })).toEqual({
      ok: true,
      value: [{ target_department_id: d, message: "Hi" }],
    });
    expect(parseCascadingCreate({ target_department_id: null, message: "All" })).toEqual({
      ok: true,
      value: [{ target_department_id: null, message: "All" }],
    });
    expect(parseCascadingCreate({ messages: [{ target_department_id: d, message: "a" }, { target_department_id: d, message: "b" }] }).ok).toBe(true);
    expect(parseCascadingCreate({ messages: [] }).ok).toBe(false);
    expect(parseCascadingCreate({ target_department_id: "nope", message: "a" }).ok).toBe(false);
    expect(parseCascadingCreate({ target_department_id: d, message: "  " }).ok).toBe(false);
    expect(parseCascadingCreate({ target_department_id: d, message: "a", from_team_id: d }).ok).toBe(false);
  });

  it("validates history paging", () => {
    expect(parseHistoryQuery(q(""))).toEqual({ ok: true, value: { limit: 20, cursor: null, offset: null } });
    expect(parseHistoryQuery(q("limit=5&offset=10"))).toEqual({ ok: true, value: { limit: 5, cursor: null, offset: 10 } });
    expect(parseHistoryQuery(q("limit=101")).ok).toBe(false);
    expect(parseHistoryQuery(q("cursor=abc&offset=1")).ok).toBe(false);
  });
});
