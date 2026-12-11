import { describe, expect, it } from "vitest";
import { isAwayOn, isIsoDate, parseDateRange, planRotationDates, sastDate, weekdayOf } from "./dates";

describe("prayer-set dates", () => {
  it("knows real dates and weekdays", () => {
    expect(isIsoDate("2027-01-12")).toBe(true);
    expect(isIsoDate("2027-02-30")).toBe(false);
    expect(weekdayOf("2027-01-12")).toBe("tue");
    expect(weekdayOf("2027-01-14")).toBe("thu");
    expect(weekdayOf("2027-01-17")).toBe("sun");
  });

  it("plans Tue–Fri only, alternating Blue/Red by week (Q1 2027: 12 Jan – 5 Feb)", () => {
    const plan = planRotationDates({ start_date: "2027-01-11", end_date: "2027-02-05", week1_colour: "blue" });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.dates).toHaveLength(16);
    expect(plan.dates.every((d) => ["tue", "wed", "thu", "fri"].includes(d.weekday))).toBe(true);
    expect(plan.dates.slice(0, 4).map((d) => d.colour)).toEqual(["blue", "blue", "blue", "blue"]);
    expect(plan.dates[4]).toMatchObject({ set_date: "2027-01-19", colour: "red" });
    expect(plan.dates[8].colour).toBe("blue");
  });

  it("a skipped week (In-House Week) does not break the alternation", () => {
    const skip = ["2027-01-19", "2027-01-20", "2027-01-21", "2027-01-22"];
    const plan = planRotationDates({ start_date: "2027-01-12", end_date: "2027-01-29", week1_colour: "red", skip_dates: skip });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.dates.map((d) => d.set_date)).not.toContain("2027-01-19");
    expect(plan.dates.find((d) => d.set_date === "2027-01-26")?.colour).toBe("blue");
  });

  it("uses exactly the dates given, with per-date colour overrides", () => {
    const plan = planRotationDates({
      start_date: "2027-01-12",
      end_date: "2027-01-31",
      week1_colour: "blue",
      dates: [{ date: "2027-01-14" }, { date: "2027-01-12", colour: "red" }],
    });
    expect(plan.ok && plan.dates).toEqual([
      { set_date: "2027-01-12", weekday: "tue", colour: "red" },
      { set_date: "2027-01-14", weekday: "thu", colour: "blue" },
    ]);
  });

  it("rejects Mondays, dates outside the rotation and empty rotations", () => {
    expect(planRotationDates({ start_date: "2027-01-11", end_date: "2027-01-31", week1_colour: "blue", dates: [{ date: "2027-01-11" }] }).ok).toBe(false);
    expect(planRotationDates({ start_date: "2027-01-12", end_date: "2027-01-31", week1_colour: "blue", dates: [{ date: "2027-02-02" }] }).ok).toBe(false);
    expect(planRotationDates({ start_date: "2027-01-16", end_date: "2027-01-18", week1_colour: "blue" }).ok).toBe(false);
  });

  it("parses daterange literals as inclusive ranges", () => {
    expect(parseDateRange("[2027-01-26,2027-01-30)")).toEqual({ from: "2027-01-26", to: "2027-01-29" });
    expect(parseDateRange("[2027-01-26,2027-01-26]")).toEqual({ from: "2027-01-26", to: "2027-01-26" });
    expect(parseDateRange("empty")).toBeNull();
    expect(isAwayOn(["[2027-01-26,2027-01-30)"], "2027-01-29")).toBe(true);
    expect(isAwayOn(["[2027-01-26,2027-01-30)"], "2027-01-30")).toBe(false);
  });

  it("uses the Johannesburg day", () => {
    expect(sastDate("2027-01-11T22:30:00Z")).toBe("2027-01-12");
    expect(sastDate("2027-01-11T21:30:00Z")).toBe("2027-01-11");
  });
});
