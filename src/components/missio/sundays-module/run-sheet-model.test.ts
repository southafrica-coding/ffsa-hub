import { describe, expect, it } from "vitest";
import type { RunSheetItem } from "@/lib/missio/serve-join/pco-plan-items";
import { EXAMPLE_RUN_SHEET } from "./run-sheet.fixtures";
import { buildRunSheetModel, lengthLabel, runningClocks, sanitizeNoteCategory, serviceMinutes, stampLabel, timeLines } from "./run-sheet-model";
import { runSheetPageDecision, runSheetStateFromResult, runSheetStateFromStatus } from "./run-sheet-state";

const START = "2026-12-06T07:00:00Z"; // 09:00 SAST

function it_(id: string, pos: RunSheetItem["servicePosition"], minutes: number | null, kind: RunSheetItem["kind"] = "item"): RunSheetItem {
  return {
    id,
    kind,
    title: id,
    description: null,
    lengthSeconds: minutes == null ? null : minutes * 60,
    servicePosition: pos,
    song: null,
    notes: [],
  };
}

describe("runningClocks", () => {
  it("matches the mock: pre counts back, during runs on, ≈ after a missing length, post carries on", () => {
    const clocks = runningClocks(EXAMPLE_RUN_SHEET.items, EXAMPLE_RUN_SHEET.plan.startsAt);
    const show = (id: string) => {
      const cell = clocks.get(id);
      return cell ? `${cell.approx ? "≈" : ""}${cell.at}` : null;
    };
    expect(show("pre-1")).toBe("08:15");
    expect(show("pre-2")).toBe("08:45");
    expect(show("h-1")).toBeNull();
    expect(show("d-1")).toBe("09:00");
    expect(show("s-1")).toBe("09:03");
    expect(show("s-2")).toBe("09:08");
    expect(show("d-2")).toBe("09:12");
    expect(show("s-3")).toBe("09:15");
    expect(show("d-3")).toBeNull();
    expect(show("d-4")).toBe("≈09:20");
    expect(show("s-4")).toBe("≈09:48");
    expect(show("d-5")).toBe("≈09:52");
    expect(show("post-1")).toBe("≈09:54");
    expect(show("post-2")).toBe("≈10:09");
  });

  it("a missing length in pre makes earlier pre items approximate", () => {
    const clocks = runningClocks([it_("a", "pre", 10), it_("b", "pre", null), it_("c", "pre", 5), it_("d", "during", 5)], START);
    expect(clocks.get("c")).toEqual({ at: "08:55", approx: false });
    expect(clocks.get("b")).toBeNull();
    expect(clocks.get("a")).toEqual({ at: "08:45", approx: true });
    expect(clocks.get("d")).toEqual({ at: "09:00", approx: false });
  });

  it("treats 0 like a missing length and ignores headers", () => {
    const clocks = runningClocks([it_("h", "during", null, "header"), it_("x", "during", 0), it_("y", "during", 4)], START);
    expect(clocks.get("h")).toBeNull();
    expect(clocks.get("x")).toBeNull();
    expect(clocks.get("y")).toEqual({ at: "09:00", approx: true });
  });

  it("gives no clocks without a start time", () => {
    const clocks = runningClocks([it_("a", "during", 4)], null);
    expect(clocks.get("a")).toBeNull();
  });
});

describe("plan details", () => {
  it("sums during lengths only", () => {
    expect(serviceMinutes(EXAMPLE_RUN_SHEET.items)).toBe(54);
    expect(serviceMinutes([it_("a", "pre", 10)])).toBeNull();
  });

  it("formats lengths", () => {
    expect(lengthLabel(null)).toBeNull();
    expect(lengthLabel(0)).toBeNull();
    expect(lengthLabel(30)).toBe("1 min");
    expect(lengthLabel(1680)).toBe("28 min");
  });

  it("lists times in SAST with the day when it isn't the service date", () => {
    expect(timeLines(EXAMPLE_RUN_SHEET.plan.times, "2026-12-06")).toEqual([
      { label: "Setup", value: "Sat 14:00–15:30" },
      { label: "Rehearsal", value: "Sat 15:30–17:00" },
      { label: "Service", value: "09:00–10:30" },
    ]);
  });

  it("formats both stamps, and drops a missing PCO update time", () => {
    expect(stampLabel("2026-12-02T12:37:00Z")).toBe("2 Dec 2026, 14:37 SAST");
    expect(stampLabel(null)).toBeNull();
    expect(stampLabel("not a date")).toBeNull();
  });

  it("builds the mock's model", () => {
    const model = buildRunSheetModel(EXAMPLE_RUN_SHEET);
    expect(model.dateLabel).toBe("Sunday 6 December 2026");
    expect(model.title).toBe("Sunday Gathering");
    expect(model.seriesTitle).toBe("The Way of Jesus");
    expect(model.facts.map((note) => note.category)).toEqual(["Rooms", "Rows"]);
    expect(model.planNotes).toHaveLength(4);
    expect(model.anyApprox).toBe(true);
    expect(model.updatedLabel).toBe("2 Dec 2026, 11:05 SAST");
    expect(model.fetchedLabel).toBe("2 Dec 2026, 14:37 SAST");
    expect(model.sections.map((section) => section.label)).toEqual([
      "Before the service",
      "During the service",
      "After the service",
    ]);
    const firstSong = model.sections[1]!.rows.find((row) => row.id === "s-1");
    expect(firstSong).toMatchObject({ type: "item", songKey: "G", sub: "Standard · Morgan B.", lengthLabel: "5 min" });
  });

  it("falls back to the series title, then Missio Sunday", () => {
    const plan = { ...EXAMPLE_RUN_SHEET.plan, title: null };
    expect(buildRunSheetModel({ ...EXAMPLE_RUN_SHEET, plan }).title).toBe("The Way of Jesus");
    expect(buildRunSheetModel({ ...EXAMPLE_RUN_SHEET, plan }).seriesTitle).toBeNull();
    expect(buildRunSheetModel({ ...EXAMPLE_RUN_SHEET, plan: { ...plan, seriesTitle: null } }).title).toBe("Missio Sunday");
  });

  it("skips the derived label when PCO already has that header", () => {
    const items = [{ ...it_("h", "pre", null, "header"), title: "Before the Service " }, it_("a", "pre", 10)];
    const model = buildRunSheetModel({ ...EXAMPLE_RUN_SHEET, items });
    expect(model.sections).toHaveLength(1);
    expect(model.sections[0]!.label).toBeNull();
  });
});

describe("run sheet state", () => {
  it("maps results and statuses to our own states", () => {
    const base = { serviceTypeId: "x", fetchedAt: null, runSheet: null };
    expect(runSheetStateFromResult({ ...base, status: "ok", runSheet: EXAMPLE_RUN_SHEET }).kind).toBe("ok");
    expect(runSheetStateFromResult({ ...base, status: "ok" }).kind).toBe("no_upcoming_plan");
    expect(runSheetStateFromResult({ ...base, status: "disabled" }).kind).toBe("disabled");
    expect(runSheetStateFromResult({ ...base, status: "not_configured" }).kind).toBe("not_configured");
    expect(runSheetStateFromResult({ ...base, status: "no_upcoming_plan" }).kind).toBe("no_upcoming_plan");
    expect(runSheetStateFromResult({ ...base, status: "unavailable" }).kind).toBe("unavailable");
    expect(runSheetStateFromResult({ ...base, status: "weird" as never }).kind).toBe("unavailable");
    expect(runSheetStateFromResult(null).kind).toBe("unavailable");
    expect(runSheetStateFromStatus(401).kind).toBe("unauthenticated");
    expect(runSheetStateFromStatus(403).kind).toBe("forbidden");
    expect(runSheetStateFromStatus(500).kind).toBe("unavailable");
  });
});

describe("sanitizeNoteCategory", () => {
  it("keeps ordinary PCO labels and falls back after scrubbing contact or HTML", () => {
    expect(sanitizeNoteCategory("Rooms")).toBe("Rooms");
    expect(sanitizeNoteCategory("Rows")).toBe("Rows");
    expect(sanitizeNoteCategory("Service")).toBe("Service");
    expect(sanitizeNoteCategory("Point person")).toBe("Point person");
    expect(sanitizeNoteCategory("  ")).toBe("Note");
    expect(sanitizeNoteCategory(null)).toBe("Note");
    expect(sanitizeNoteCategory("Contact <b>Lead</b>")).toBe("Contact Lead");
    expect(sanitizeNoteCategory("Email pastor@example.test")).toBe("Email");
    expect(sanitizeNoteCategory("Call +27 11 122 2333")).toBe("Call");
    expect(sanitizeNoteCategory("See https://wa.me/27821234567")).toBe("See");
    expect(sanitizeNoteCategory("pastor@example.test")).toBe("Note");
    expect(sanitizeNoteCategory("<script>alert(1)</script>")).toBe("Note");
  });

  it("scrubs categories on the view model, including fact chips and item notes", () => {
    const sheet = {
      ...EXAMPLE_RUN_SHEET,
      plan: {
        ...EXAMPLE_RUN_SHEET.plan,
        notes: [
          { category: "Rooms", content: "Hall A" },
          { category: "Contact", content: "Kept body" },
          { category: "Email pastor@example.test", content: "Dropped label" },
        ],
      },
      items: [
        {
          id: "n1",
          kind: "item" as const,
          title: "Welcome",
          description: null,
          lengthSeconds: 60,
          servicePosition: "during" as const,
          song: null,
          notes: [{ category: "Call +27111222333", content: "Desk" }],
        },
      ],
    };
    const model = buildRunSheetModel(sheet);
    expect(model.facts.map((note) => note.category)).toEqual(["Rooms"]);
    expect(model.planNotes.map((note) => note.category)).toEqual(["Rooms", "Contact", "Email"]);
    const row = model.sections[0]!.rows[0];
    expect(row?.type === "item" && row.notes[0]?.category).toBe("Call");
  });
});

describe("runSheetPageDecision", () => {
  it("redirects a 401 to /login and maps other statuses in-page", () => {
    expect(runSheetPageDecision({ response: { status: 401 } })).toEqual({
      redirectTo: "/login?redirect=" + encodeURIComponent("/missio/sundays/run-sheet"),
    });
    expect(runSheetPageDecision({ response: { status: 403 } })).toEqual({ state: { kind: "forbidden" } });
    expect(runSheetPageDecision({ response: { status: 500 } })).toEqual({ state: { kind: "unavailable" } });
    const ok = runSheetPageDecision({
      result: { status: "ok", serviceTypeId: "x", fetchedAt: null, runSheet: EXAMPLE_RUN_SHEET },
    });
    expect(ok).toEqual({ state: { kind: "ok", sheet: EXAMPLE_RUN_SHEET } });
  });
});
