// Public holidays and the holiday break in Fleet's rules (Gideon, 1 Dec 2026): routine
// checks, the first free 48 hours, Today and workshop bookings. Data without `closed` (the
// reference app, the parity test) is unchanged.

import { describe, expect, it } from "vitest";
import { seedFleetData, withVehicle } from "../testing/seed";
import { suggestGap, todayTasks, visitClosedDays, weekly, type FleetData } from "./index";

const BREAK = [{ from: "2026-12-11", to: "2027-01-10", label: "Holiday break" }];
const on = (today: string, closures = BREAK): FleetData => ({ ...seedFleetData(today), closed: { closures } });
const assignDay = (F: FleetData, id: string, wd: number): FleetData => ({ ...F, schedule: { ...(F.schedule || {}), assign: { ...(F.schedule?.assign || {}), [id]: wd } } });

describe("routine checks", () => {
  it("in the break: no check that week", () => {
    const F = assignDay(on("2026-12-14"), "h1-2", 3);
    const w = weekly(F, F.vehicles.find((v) => v.id === "h1-2")!);
    expect(w.st).toBe("skip");
    expect(w.label).toBe("No check: Holiday break (until Sun, 10 Jan)");
  });
  it("on a public holiday: the next working day that week, or none if the week runs out", () => {
    const F = assignDay(on("2026-12-14", []), "h1-2", 3); // Wed 16 Dec, Day of Reconciliation
    const w = weekly(F, F.vehicles.find((v) => v.id === "h1-2")!);
    expect(w.date).toBe("2026-12-17");
    expect(w.st).toBe("planned");
    const G = assignDay(on("2027-03-22", []), "h1-2", 5); // Good Friday, 26 Mar 2027
    expect(weekly(G, G.vehicles.find((v) => v.id === "h1-2")!).label).toBe("No check this week: Fri, 26 Mar is a public holiday");
  });
  it("without closures data: unchanged", () => {
    const F = assignDay(seedFleetData("2026-12-14"), "h1-2", 3);
    expect(weekly(F, F.vehicles.find((v) => v.id === "h1-2")!).date).toBe("2026-12-16");
  });
});

describe("first free 48 hours", () => {
  it("skips public holidays and the break", () => {
    const F = { ...on("2026-12-14", []), trips: [], visits: [] };
    expect(suggestGap(F, "h1-2")).toEqual({ from: "2026-12-17", to: "2026-12-18" }); // not Tue 15 + Wed 16 (holiday)
    const G = { ...on("2026-12-07"), trips: [], visits: [] };
    expect(suggestGap(G, "h1-2")).toEqual({ from: "2026-12-08", to: "2026-12-09" });
    const H = { ...on("2026-12-10"), trips: [], visits: [] };
    expect(suggestGap(H, "h1-2")).toEqual({ from: "2027-01-11", to: "2027-01-12" }); // after the break
  });
});

describe("Today", () => {
  const trip = (from: string, to: string) => ({ id: "t", vehicleId: "h1-2", from, to, label: "Canada" });
  it("a vehicle back during the break: its post-rental inspection is still listed on the first day back", () => {
    const F = { ...on("2027-01-11"), trips: [trip("2026-12-01", "2026-12-15")] };
    expect(todayTasks(F).tasks.some((t) => t.v.id === "h1-2" && t.title === "Post-rental inspection")).toBe(true);
    const G = { ...seedFleetData("2027-01-11"), trips: [trip("2026-12-01", "2026-12-15")] };
    expect(todayTasks(G).tasks.some((t) => t.v.id === "h1-2" && t.title === "Post-rental inspection")).toBe(false); // the old 7 days
  });
  it("a vehicle leaving during the break: its pre-rental inspection in the week before", () => {
    const F = { ...on("2026-12-07"), trips: [trip("2026-12-20", "2026-12-28")] };
    const t = todayTasks(F).tasks.find((x) => x.v.id === "h1-2" && x.title === "Pre-rental inspection before the break");
    expect(t?.sub).toBe("Leaves Sun, 20 Dec during the holiday break (Canada, back Mon, 28 Dec)");
    expect(todayTasks({ ...on("2026-11-30"), trips: [trip("2026-12-20", "2026-12-28")] }).tasks.some((x) => x.title === "Pre-rental inspection before the break")).toBe(false); // too early
    const done = withVehicle({ ...on("2026-12-08"), trips: [trip("2026-12-20", "2026-12-28")] }, "h1-2", { lastInspection: { type: "pre", date: "2026-12-07" } });
    expect(todayTasks(done).tasks.some((x) => x.v.id === "h1-2" && x.title === "Pre-rental inspection before the break")).toBe(false);
  });
});

describe("workshop bookings", () => {
  it("lists the closed days a booked visit falls on", () => {
    const F = on("2026-12-01");
    expect(visitClosedDays(on("2026-12-01", []), { id: "new", status: "booked", kind: "Service", date: "2026-12-15", until: "2026-12-16" })).toEqual(["Wed, 16 Dec (Public holiday)"]);
    expect(visitClosedDays(F, { id: "new", status: "booked", kind: "Service", date: "2026-12-15", until: "2026-12-16" })).toEqual(["Tue, 15 Dec (Holiday break)", "Wed, 16 Dec (Holiday break)"]);
    expect(visitClosedDays(F, { id: "new", status: "booked", kind: "Service", date: "2026-12-10", until: "2026-12-11" })).toEqual(["Fri, 11 Dec (Holiday break)"]);
    expect(visitClosedDays(F, { id: "new", status: "booked", kind: "Service", date: "2026-12-08", until: "2026-12-09" })).toEqual([]);
  });
});
