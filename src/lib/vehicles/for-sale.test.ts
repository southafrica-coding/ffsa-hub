// "For sale": bookable, but nothing past 10 days (Gideon, 1 Dec 2026), and changing a
// booking's vehicles never loses the old ones when the new ones are refused.

import { describe, expect, it } from "vitest";
import { forSaleBlocked, forSaleError, forSaleLimit, pastForSaleLimit } from "./for-sale";
import { setBookingVehicles } from "@/services/vehicles";
import { createFakeDb } from "./testing/fake-db";

const TODAY = "2026-12-01";

describe("the 10-day limit", () => {
  it("every day of the booking must be within the next 10 days (the due-back day is the day after)", () => {
    expect(forSaleLimit(TODAY)).toBe("2026-12-11");
    expect(pastForSaleLimit("2026-12-12", TODAY)).toBe(false); // last day 11 Dec: allowed
    expect(pastForSaleLimit("2026-12-13", TODAY)).toBe(true); // last day 12 Dec: refused
  });
  it("says which vehicle, and the last day it can be booked for", () => {
    expect(forSaleError(["VW Kombi"], TODAY)).toBe("The VW Kombi is for sale, so it can only be booked up to Fri, 11 Dec. Pick another vehicle or end the booking by then.");
    expect(forSaleError(["Kombi", "H1 #2"], TODAY)).toMatch(/^Kombi and H1 #2 are for sale, so they can only/);
  });
  it("lists the active vehicles for sale only when the booking goes past the limit", async () => {
    const db = createFakeDb({
      vehicles: [{ id: "k", name: "VW Kombi", status: "active" }, { id: "h", name: "H1", status: "active" }, { id: "r", name: "Old", status: "retired" }],
      fleet_vehicle_details: [{ vehicle_id: "k", fleet_status: "For sale" }, { vehicle_id: "h", fleet_status: "In service" }, { vehicle_id: "r", fleet_status: "For sale" }],
    });
    expect(await forSaleBlocked(db, "2026-12-12", TODAY)).toEqual([]);
    expect(await forSaleBlocked(db, "2026-12-20", TODAY)).toEqual([{ id: "k", name: "VW Kombi" }]);
  });
});

describe("setBookingVehicles", () => {
  it("adds the new vehicles before removing the old, and keeps everything when the add is refused", async () => {
    const db = createFakeDb({ vehicle_booking_assignments: [{ vehicle_booking_id: "b", vehicle_id: "old" }, { vehicle_booking_id: "b", vehicle_id: "keep" }] });
    expect(await setBookingVehicles(db, "b", ["keep", "new"])).toEqual({ error: null });
    expect(db.tables.vehicle_booking_assignments.map((r) => String(r.vehicle_id)).sort()).toEqual(["keep", "new"]);

    // A refused insert (the database's for-sale check): the booking keeps its vehicles.
    const real = db.from.bind(db);
    const refusing = { ...db, from: (t: string) => (t === "vehicle_booking_assignments" ? { ...real(t), insert: async () => ({ error: { message: "VW Kombi is for sale" } }) } : real(t)) };
    const r = await setBookingVehicles(refusing, "b", ["sold"]);
    expect(r.error).toMatchObject({ message: "VW Kombi is for sale" });
    expect(db.tables.vehicle_booking_assignments.map((x) => String(x.vehicle_id)).sort()).toEqual(["keep", "new"]);
  });
});
