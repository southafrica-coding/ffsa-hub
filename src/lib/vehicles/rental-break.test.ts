// Booking messages around public holidays and the holiday break (Gideon, 1 Dec 2026).

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { coordinatorDueBackDays, planRentalSends, type RentalBooking, type RentalUser } from "./rental-schedule";
import { rentalMessage, toSlackText } from "./rental-messages";

const BREAK = [{ from: "2026-12-11", to: "2027-01-10", label: "Holiday break" }];
const users = new Map<string, RentalUser>([
  ["host", { id: "host", name: "Thandi Mokoena", firstName: "Thandi", email: "thandi@example.org", slackUserId: "U1" }],
  ["coord", { id: "coord", name: "Gideon Botha", firstName: "Gideon", email: "g@example.org", slackUserId: "U2" }],
]);
const coordinator = { name: "Gideon Botha", phone: "082 000 0000", userId: "coord" };
const booking = (over: Partial<RentalBooking>): RentalBooking => ({
  id: "b1",
  booking_name: "Canada team",
  purpose: "international_team",
  status: "approved",
  checkout_date: "2026-12-01",
  return_date: "2026-12-15",
  requested_by: "host",
  requester_name: "Thandi Mokoena",
  requester_email: null,
  vehicles: [{ id: "v1", name: "VW Kombi", reg: "KLK 556 NW", fuel: "diesel" }],
  drivers: [{ name: "Sam Taylor", email: "sam@example.org", user_id: null }],
  ...over,
});
const plan = (today: string, phase: "pickup" | "return", bookings: RentalBooking[], closures = BREAK) =>
  planRentalSends({ today, phase, bookings, users, coordinator, closures, contactEmail: "gideon@ffsouthafrica.com" });
const who = (p: ReturnType<typeof plan>) => p.sends.map((s) => `${s.kind} → ${s.to.name}`);

describe("in the holiday break", () => {
  it("due back: the usual messages, plus break-return to the host and the coordinator", () => {
    const p = plan("2026-12-15", "return", [booking({})]);
    expect(who(p)).toEqual(["return-day → Thandi Mokoena", "return-day → Sam Taylor", "break-return → Thandi Mokoena", "break-return → Gideon Botha"]);
    // The coordinator's own "due back today" (with Returned) waits for the first day back.
    expect(p.dueBack).toEqual([]);
    const m = rentalMessage("break-return", p.sends[3].ctx);
    const text = toSlackText(m);
    expect(m.subject).toBe("Holiday break: post-rental inspection when VW Kombi is back (Canada team)");
    expect(text).toContain("FFSA is closed for the holiday break until *Sunday, 10 January*");
    expect(text).toContain("*Thandi Mokoena* (who booked) or *Gideon Botha*");
    expect(text).toContain("book a full valet wash too");
    expect(text).toMatch(/VW Kombi: https?:\/\/.+\/bookings\/vehicles\/fleet\/v1\/inspect\?type=post&booking=b1/);
    expect(text).toContain("Questions? Write to *gideon@ffsouthafrica.com*.");
  });

  it("pick-up: the usual messages, plus break-pickup to the host and the coordinator", () => {
    const p = plan("2026-12-20", "pickup", [booking({ id: "b2", booking_name: "Kenya team", checkout_date: "2026-12-20", return_date: "2026-12-28" })]);
    expect(who(p)).toEqual(["pickup-point → Thandi Mokoena", "pickup-driver → Sam Taylor", "break-pickup → Thandi Mokoena", "break-pickup → Gideon Botha"]);
    expect(toSlackText(rentalMessage("break-pickup", p.sends[2].ctx))).toContain("The *pre-rental inspection* still needs doing before anyone drives off");
  });

  it("when the host is the coordinator, they get it once", () => {
    const p = plan("2026-12-15", "return", [booking({ requested_by: "coord", requester_name: "Gideon Botha" })]);
    expect(who(p).filter((x) => x.startsWith("break-return"))).toEqual(["break-return → Gideon Botha"]);
  });

  it("outside the break: no break messages", () => {
    expect(who(plan("2026-12-04", "return", [booking({ return_date: "2026-12-04" })]))).toEqual(["return-day → Thandi Mokoena", "return-day → Sam Taylor"]);
  });
});

describe("the coordinator's due-back message", () => {
  it("waits on a closed day, and the first open day sends it for every booking due back since", () => {
    expect(coordinatorDueBackDays("2026-12-16", [])).toEqual([]); // public holiday
    expect(coordinatorDueBackDays("2026-12-17", [])).toEqual(["2026-12-17", "2026-12-16"]);
    expect(coordinatorDueBackDays("2026-12-21", BREAK)).toEqual([]);
    expect(coordinatorDueBackDays("2027-01-11", BREAK)).toHaveLength(32); // 11 Jan and the 31 break days
    expect(coordinatorDueBackDays("2026-12-05", [])).toEqual(["2026-12-05"]); // a Saturday isn't closed: as before
    const p = plan("2027-01-11", "return", [booking({}), booking({ id: "b3", return_date: "2026-12-20", returned_at: "2026-12-20T09:00:00Z" })]);
    expect(p.dueBack.map((b) => b.id)).toEqual(["b1"]); // b3 was already returned
  });
});
