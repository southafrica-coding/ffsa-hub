import { describe, expect, it } from "vitest";
import {
  confirmCopy,
  defaultOutcomes,
  formatEndedOn,
  needsWrapUp,
  reminderDue,
  remindersEnabled,
  schoolEndDate,
  schoolHasEnded,
  summarizeOutcomes,
  summaryLine,
  validateWrapUpPayload,
  wrapUpCompletedAt,
  wrapUpNeedsYouCopy,
  enrollmentStatusDisplay,
} from "./wrap-up";

const TODAY = "2026-11-30";
const END = "2026-11-20";
const A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-cccc-cccc-cccccccccccc";

describe("schoolEndDate / schoolHasEnded", () => {
  it("uses the latest non-archived course end date", () => {
    expect(
      schoolEndDate([
        { end_date: "2026-09-01", status: "active" },
        { end_date: "2026-11-20", status: "active" },
        { end_date: "2026-12-01", status: "archived" },
        { end_date: null, status: "active" },
      ])
    ).toBe("2026-11-20");
    expect(schoolEndDate([{ end_date: null }])).toBeNull();
  });

  it("treats the end date itself as still running", () => {
    expect(schoolHasEnded(END, END)).toBe(false);
    expect(schoolHasEnded(END, "2026-11-21")).toBe(true);
    expect(schoolHasEnded(null, TODAY)).toBe(false);
  });
});

describe("needsWrapUp / reminderDue", () => {
  it("is true the day after the end date when arrived students remain and wrap-up has not happened", () => {
    expect(needsWrapUp({ endDate: END, wrappedUpAt: null, arrivedCount: 47, today: TODAY })).toBe(true);
    expect(reminderDue({ endDate: END, wrappedUpAt: null, arrivedCount: 47, today: TODAY })).toBe(true);
  });

  it("is false before the school ends, with no arrivals, or after wrap-up", () => {
    expect(needsWrapUp({ endDate: END, wrappedUpAt: null, arrivedCount: 47, today: END })).toBe(false);
    expect(needsWrapUp({ endDate: "2026-12-04", wrappedUpAt: null, arrivedCount: 43, today: TODAY })).toBe(false);
    expect(needsWrapUp({ endDate: END, wrappedUpAt: null, arrivedCount: 0, today: TODAY })).toBe(false);
    expect(needsWrapUp({ endDate: END, wrappedUpAt: "2026-11-30T10:00:00Z", arrivedCount: 47, today: TODAY })).toBe(false);
    expect(needsWrapUp({ endDate: null, wrappedUpAt: null, arrivedCount: 10, today: TODAY })).toBe(false);
  });
});

describe("default list and confirm summary", () => {
  it("pre-selects everyone who arrived as Graduated", () => {
    expect(defaultOutcomes([A, B, C])).toEqual([
      { id: A, status: "graduated" },
      { id: B, status: "graduated" },
      { id: C, status: "graduated" },
    ]);
  });

  it("summarises mixed outcomes the way the confirm sheet does", () => {
    const outcomes = [
      ...defaultOutcomes(Array.from({ length: 45 }, (_, i) => `g${i}`)),
      { id: "left", status: "decided_to_leave" as const },
      { id: "didnt", status: "did_not_graduate" as const },
    ];
    const s = summarizeOutcomes(outcomes);
    expect(s).toEqual({ graduated: 45, left: 1, didnt: 1, total: 47 });
    expect(summaryLine(s)).toBe("45 graduating · 1 left early · 1 didn’t graduate");
    expect(confirmCopy(s, END)).toBe(
      "45 students will be marked Graduated, 1 Left early, and 1 Didn’t graduate. Their completion date will be 20 Nov 2026."
    );
  });

  it("uses the school end date, not now, for completed_at", () => {
    expect(wrapUpCompletedAt(END)).toBe("2026-11-20T12:00:00.000+02:00");
    expect(formatEndedOn(END)).toBe("20 Nov");
    expect(wrapUpNeedsYouCopy({ endDate: END, arrivedCount: 47 })).toBe(
      "This school ended 20 Nov. Record outcomes for 47 students."
    );
    expect(wrapUpNeedsYouCopy({ endDate: END, arrivedCount: 1 })).toBe(
      "This school ended 20 Nov. Record outcomes for 1 student."
    );
  });

  it("stamps noon SAST so a school ending 28 Nov still displays 28 Nov after a UTC round-trip", () => {
    const stored = wrapUpCompletedAt("2026-11-28");
    expect(stored).toBe("2026-11-28T12:00:00.000+02:00");
    // PostgREST's to_json emits timestamptz in UTC ("2026-11-28T10:00:00+00:00").
    const utc = new Date(stored).toISOString();
    expect(utc).toBe("2026-11-28T10:00:00.000Z");
    expect(utc.slice(0, 10)).toBe("2026-11-28");
    expect(formatEndedOn("2026-11-28")).toBe("28 Nov");
  });
});

describe("validateWrapUpPayload", () => {
  const base = {
    today: TODAY,
    endDate: END,
    wrappedUpAt: null as string | null,
    arrivedIds: [A, B],
    outcomes: defaultOutcomes([A, B]),
  };

  it("accepts a default-all-graduated payload and a mixed one", () => {
    expect(validateWrapUpPayload(base)).toEqual({ ok: true });
    expect(
      validateWrapUpPayload({
        ...base,
        outcomes: [
          { id: A, status: "graduated" },
          { id: B, status: "decided_to_leave" },
        ],
      })
    ).toEqual({ ok: true });
  });

  it("refuses before the end date", () => {
    const r = validateWrapUpPayload({ ...base, today: "2026-11-20" });
    expect(r).toEqual({ ok: false, status: 400, error: "This school has not ended yet." });
  });

  it("returns 409 on a second wrap-up", () => {
    const r = validateWrapUpPayload({ ...base, wrappedUpAt: "2026-11-30T10:00:00Z" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(409);
  });

  it("refuses removals, extras, duplicates, and invalid statuses", () => {
    expect(validateWrapUpPayload({ ...base, outcomes: defaultOutcomes([A]) }).ok).toBe(false);
    expect(validateWrapUpPayload({ ...base, outcomes: defaultOutcomes([A, B, C]) }).ok).toBe(false);
    expect(
      validateWrapUpPayload({
        ...base,
        outcomes: [
          { id: A, status: "graduated" },
          { id: A, status: "did_not_graduate" },
        ],
      }).ok
    ).toBe(false);
    expect(
      validateWrapUpPayload({
        ...base,
        outcomes: [
          { id: A, status: "graduated" },
          { id: B, status: "dismissed" as "graduated" },
        ],
      }).ok
    ).toBe(false);
    expect(validateWrapUpPayload({ ...base, arrivedIds: [], outcomes: [] }).ok).toBe(false);
  });
});

describe("remindersEnabled", () => {
  it("is off by default and only on for an explicit flag", () => {
    expect(remindersEnabled({})).toBe(false);
    expect(remindersEnabled({ SCHOOL_WRAP_UP_REMINDERS: "" })).toBe(false);
    expect(remindersEnabled({ SCHOOL_WRAP_UP_REMINDERS: "0" })).toBe(false);
    expect(remindersEnabled({ SCHOOL_WRAP_UP_REMINDERS: "1" })).toBe(true);
    expect(remindersEnabled({ SCHOOL_WRAP_UP_REMINDERS: "true" })).toBe(true);
  });
});

describe("enrollmentStatusDisplay", () => {
  it("uses the wrap-up badge labels", () => {
    expect(enrollmentStatusDisplay("graduated")).toBe("Graduated");
    expect(enrollmentStatusDisplay("decided_to_leave")).toBe("Left early");
    expect(enrollmentStatusDisplay("did_not_graduate")).toBe("Didn’t graduate");
    expect(enrollmentStatusDisplay("completed")).toBe("Graduated");
  });
});

