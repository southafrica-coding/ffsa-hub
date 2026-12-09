import { describe, expect, it } from "vitest";
import { checkOpenSunday } from "./window";

// 2026-11-29 is a Sunday. Its link closes Saturday 2026-12-05 23:59:59 SAST (21:59:59Z).
const SUNDAY = "2026-11-29";
const at = (iso: string) => new Date(iso);

describe("checkOpenSunday", () => {
  it("accepts a Sunday on the day itself (SAST) and through the following Saturday", () => {
    expect(checkOpenSunday(SUNDAY, at("2026-11-29T00:00:00+02:00"))).toEqual({ ok: true, sunday: SUNDAY });
    expect(checkOpenSunday(SUNDAY, at("2026-12-02T14:00:00+02:00"))).toEqual({ ok: true, sunday: SUNDAY });
    expect(checkOpenSunday(SUNDAY, at("2026-12-05T23:59:59+02:00")).ok).toBe(true);
  });

  it("closes at Saturday 23:59:59 SAST, like the personal links", () => {
    expect(checkOpenSunday(SUNDAY, at("2026-12-06T00:00:00+02:00"))).toEqual({ ok: false, reason: "expired" });
    expect(checkOpenSunday("2026-11-22", at("2026-12-02T12:00:00+02:00"))).toEqual({ ok: false, reason: "expired" });
  });

  it("rejects a future Sunday, using SAST not UTC", () => {
    expect(checkOpenSunday("2026-12-06", at("2026-12-02T12:00:00+02:00"))).toEqual({ ok: false, reason: "future" });
    // Saturday 23:30 UTC is already Sunday 01:30 SAST: today's Sunday is allowed.
    expect(checkOpenSunday("2026-12-06", at("2026-12-05T23:30:00Z")).ok).toBe(true);
    // Saturday 21:30 UTC is Saturday 23:30 SAST: not yet.
    expect(checkOpenSunday("2026-12-06", at("2026-12-05T21:30:00Z"))).toEqual({ ok: false, reason: "future" });
  });

  it("rejects non-Sundays, impossible dates and non-strings", () => {
    const now = at("2026-12-02T12:00:00+02:00");
    for (const value of ["2026-11-30", "2026-02-30", "2026-13-01", "20261129", "2026-11-29 ", "", "x", undefined, null, 5, ["2026-11-29"]]) {
      expect(checkOpenSunday(value, now), String(value)).toEqual({ ok: false, reason: "invalid" });
    }
  });
});
