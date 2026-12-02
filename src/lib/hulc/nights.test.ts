import { describe, expect, it } from "vitest";
import { gapLines, toCounts, toNightDetail } from "./nights";
import type { NightState } from "./store";

const state = (over: Partial<NightState> = {}): NightState => ({
  night: {
    id: "n1",
    campus_id: "c1",
    title: null,
    location: "Great Hall",
    starts_at: "2026-12-02T17:00:00Z",
    status: "open",
    campus: { name: "Wits" },
    night_type: { name: "Jesus Night" },
  },
  counts: { in_room: 120, gave_life: 6, recommitted: 2, healed: 0, need_prayer: 4 },
  gaps: [
    { kind: "gave_life", counted: 6, added: 4, explained: 1, missing: 1 },
    { kind: "recommitted", counted: 2, added: 2, explained: 0, missing: 0 },
  ],
  added: { connect_card: 7, host_added: 2, after_the_night: 0 },
  ...over,
});

describe("night helpers", () => {
  it("toCounts fills every counter and drops junk", () => {
    expect(toCounts({ in_room: 3, gave_life: -2, healed: 1.7 } as never)).toEqual({
      in_room: 3,
      gave_life: 0,
      recommitted: 0,
      healed: 1,
      need_prayer: 0,
    });
    expect(toCounts(null).in_room).toBe(0);
  });

  it("gap lines come from hulc_night_gap_status, one per gap kind, in order", () => {
    const lines = gapLines(state().gaps, true);
    expect(lines.map((l) => l.kind)).toEqual(["gave_life", "recommitted", "healed", "need_prayer"]);
    expect(lines[0]).toEqual({ kind: "gave_life", counted: 6, added: 4, explained: 1, missing: 1 });
    expect(lines[2]).toEqual({ kind: "healed", counted: 0, added: 0, explained: 0, missing: 0 });
    // bigint-as-string from PostgREST still reads as a number.
    expect(gapLines([{ kind: "healed", counted: "3", added: "1", explained: "0", missing: "2" } as never], true)[2]!.missing).toBe(2);
    // F1c: without `full` (a host) the line has no added count
    expect(gapLines(state().gaps, false)[0]).toEqual({ kind: "gave_life", counted: 6, explained: 1, missing: 1 });
  });

  it("a night can close only with no gaps and not already closed", () => {
    expect(toNightDetail(state(), true).canClose).toBe(false);
    const clean = state({ gaps: [] });
    expect(toNightDetail(clean, true)).toMatchObject({
      canClose: true,
      campusName: "Wits",
      location: "Great Hall",
      nightTypeName: "Jesus Night",
      added: { total: 9, connectCard: 7, hostAdded: 2, afterTheNight: 0 },
    });
    expect(toNightDetail({ ...clean, night: { ...clean.night, status: "closed" } }, true).canClose).toBe(false);
  });
});
