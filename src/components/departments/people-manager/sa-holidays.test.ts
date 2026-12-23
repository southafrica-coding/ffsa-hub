import { describe, expect, it } from "vitest";
import { getHolidaysInRange, getUpcomingSaHolidays } from "./sa-holidays";

describe("sa-holidays", () => {
  it("finds South African public holidays inside a selected leave range", () => {
    const holidays = getHolidaysInRange("2026-12-23", "2027-01-02");
    expect(holidays.map((h) => h.day)).toEqual(["2026-12-25", "2026-12-26", "2027-01-01"]);
    expect(holidays[0].name).toBe("Christmas Day");
    expect(holidays[0].shortDate).toBe("Fri 25 Dec");
  });

  it("adds the Monday when a Sunday holiday is observed on Monday", () => {
    // 26 Dec 2027 is a Sunday, so Monday 27 Dec 2027 is a public holiday.
    const holidays = getHolidaysInRange("2027-12-24", "2027-12-28");
    expect(holidays.map((h) => h.day)).toContain("2027-12-27");
  });

  it("returns upcoming South African public holidays from a starting date", () => {
    const upcoming = getUpcomingSaHolidays("2026-12-23", 3);
    expect(upcoming.map((h) => h.day)).toEqual(["2026-12-25", "2026-12-26", "2027-01-01"]);
  });

  it("keeps the observed Monday when a Sunday holiday is last in the list (S5)", () => {
    const upcoming = getUpcomingSaHolidays("2026-12-23", 4);
    expect(upcoming.map((h) => h.day)).toEqual(["2026-12-25", "2026-12-26", "2027-01-01", "2027-03-21", "2027-03-22"]);
    expect(upcoming[4].name).toContain("observed");
  });

  it("does not add an extra day when the last holiday is not a Sunday", () => {
    expect(getUpcomingSaHolidays("2026-12-23", 3)).toHaveLength(3);
  });

  it("returns an empty list for invalid or reversed ranges", () => {
    expect(getHolidaysInRange("2026-12-28", "2026-12-23")).toEqual([]);
    expect(getHolidaysInRange("bad-date", "2026-12-28")).toEqual([]);
    expect(getUpcomingSaHolidays("nope")).toEqual([]);
  });
});
