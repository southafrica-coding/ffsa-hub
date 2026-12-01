import { describe, expect, it } from "vitest";
import { formatServiceDate, lastSundayOnOrBefore } from "./dates";

describe("lastSundayOnOrBefore", () => {
  it("returns today when today is Sunday in SAST", () => {
    // Monday 30 Nov 2026 00:30 SAST is still Sunday 29 Nov in UTC, so pick a clear SAST instant.
    // Sunday 29 Nov 2026 15:00 SAST = 13:00 UTC.
    const sundayAfternoon = new Date("2026-11-29T13:00:00.000Z");
    expect(lastSundayOnOrBefore(sundayAfternoon)).toBe("2026-11-29");
  });

  it("returns the previous Sunday on a weekday", () => {
    const tuesday = new Date("2026-12-01T13:00:00.000Z"); // 15:00 SAST Tuesday 1 Dec
    expect(lastSundayOnOrBefore(tuesday)).toBe("2026-11-29");
  });
});

describe("formatServiceDate", () => {
  it("matches the mockup", () => {
    expect(formatServiceDate("2026-11-29")).toBe("Sunday 29 November");
  });
});
