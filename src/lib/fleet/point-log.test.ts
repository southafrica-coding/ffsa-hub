// "Log a result" on one point (Gideon, 30 Nov 2026).

import { describe, expect, it } from "vitest";
import { keepFixes } from "./fixes";
import { logEntry, loggedResult } from "./point-log";
import type { ConditionEntry } from "./rules/types";

const TODAY = "2026-11-30";
const wipers = { t: "Wiper blades and horn" };
const tread = { t: "Tyre tread depth", m: { u: "mm", w: 3, f: 1.6 } };
const was: ConditionEntry = { s: "fix", d: "2026-11-19", n: "Wipers worn", i: "ins-1", t: "Wiper blades and horn", p: [] };
const base = { itemId: "m25-wipers", result: "ok", note: "New blades fitted", date: "2026-11-29", by: "Motech" };

describe("logEntry", () => {
  it("sets the point's result as of the date, with who checked it and what it replaced", () => {
    const r = logEntry(was, wipers, base, TODAY, "u1", "2026-11-30T08:00:00Z");
    expect(r).toEqual({
      value: null,
      entry: {
        s: "ok",
        d: "2026-11-29",
        n: "New blades fitted",
        p: [],
        t: "Wiper blades and horn",
        l: { by: "Motech", recordedBy: "u1", recordedAt: "2026-11-30T08:00:00Z", was: { s: "fix", d: "2026-11-19", n: "Wipers worn", i: "ins-1" } },
      },
    });
  });

  it("works on a point never checked, and keeps no inspection link", () => {
    const r = logEntry(undefined, wipers, { ...base, result: "na", note: "" }, TODAY, "u1");
    expect("entry" in r && r.entry).toMatchObject({ s: "na", t: "Wiper blades and horn" });
    expect("entry" in r && r.entry.i).toBeUndefined();
  });

  it("refuses what an inspection would refuse", () => {
    const err = (input: Partial<typeof base> & Record<string, unknown>, prev: ConditionEntry | undefined = was) =>
      (logEntry(prev, wipers, { ...base, ...input }, TODAY, "u1") as { error: string }).error;
    expect(err({ result: "maybe" })).toMatch(/Choose OK/);
    expect(err({ date: "2026-12-01" })).toMatch(/future/);
    expect(err({ date: "2026-11-18" })).toMatch(/newer result, from 2026-11-19/);
    expect(err({ date: "" })).toMatch(/date/);
    expect(err({ by: " " })).toMatch(/who checked/);
    expect(err({ result: "mon", note: "" })).toMatch(/what you found/);
    expect(err({ result: "fix", note: "" })).toMatch(/what you found/);
    expect(err({ by: "x".repeat(81) })).toMatch(/short/);
    expect((logEntry(was, undefined, base, TODAY, "u1") as { error: string }).error).toMatch(/isn’t on the checklist/);
  });

  it("grades a measured point from its value, as the inspection form does", () => {
    expect(loggedResult(tread, "1.2", "ok")).toBe("fix");
    expect(loggedResult(tread, "2.5", "ok")).toBe("mon");
    expect(loggedResult(tread, "", "na")).toBe("na");
    const r = logEntry(undefined, tread, { ...base, itemId: "tread", value: "2,5", note: "Rear tyres", result: "ok" }, TODAY, "u1");
    expect(r).toMatchObject({ value: 2.5, entry: { s: "mon", v: 2.5 } });
    expect((logEntry(undefined, tread, { ...base, value: "lots" }, TODAY, "u1") as { error: string }).error).toMatch(/number/);
  });

  it("keeps only real photo ids, up to six", () => {
    const id = (n: number) => String(n).padStart(32, "a");
    const r = logEntry(was, wipers, { ...base, photos: [id(1), "../x", 5, id(2)] }, TODAY, "u1");
    expect("entry" in r && r.entry.p).toEqual([id(1), id(2)]);
    expect((logEntry(was, wipers, { ...base, photos: [1, 2, 3, 4, 5, 6, 7].map(id) }, TODAY, "u1") as { error: string }).error).toMatch(/6 photos/);
  });
});

describe("after an inspection is deleted", () => {
  it("a logged result is kept like a fix, and a later inspection still wins", () => {
    const logged = (logEntry(was, wipers, base, TODAY, "u1") as { entry: ConditionEntry }).entry;
    expect(keepFixes({ "m25-wipers": was }, { "m25-wipers": logged })["m25-wipers"]).toBe(logged);
    const later: ConditionEntry = { s: "mon", d: "2026-12-05", i: "ins-9" };
    expect(keepFixes({ "m25-wipers": later }, { "m25-wipers": logged })["m25-wipers"]).toBe(later);
  });
});
