// A vehicle marked "For sale" in Fleet (Gideon, 1 Dec 2026): it can still be booked, but
// only for days within the next 10 days. "Nothing past 10 days": every day of the booking
// (collection to the last day it's needed) must be on or before today + 10. Migration
// 470's trigger refuses it in the database too; this is the same rule, checked first so
// nothing is half-saved and the person booking gets a plain message.

import { getForSaleVehicles } from "@/services/vehicles";
import { lastDayFrom } from "./return-day";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export const FOR_SALE_DAYS = 10;

const shift = (iso: string, days: number) => {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
export const todaySA = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg" }).format(now);

/** The last day a vehicle for sale can be booked for. */
export const forSaleLimit = (today: string) => shift(today, FOR_SALE_DAYS);

/** Does a booking due back on `returnDate` go past the limit? */
export const pastForSaleLimit = (returnDate: string, today: string) => lastDayFrom(returnDate) > forSaleLimit(today);

const fmt = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
    .format(new Date(iso + "T00:00:00Z"))
    .replace(/^(\w+),? /, "$1, "); // "Fri, 11 Dec", as the booking forms write dates

/** "The VW Kombi is for sale, so it can only be booked up to Fri 11 Dec. …" */
export function forSaleError(names: string[], today: string): string {
  const who = names.length === 1 ? `The ${names[0]} is` : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} are`;
  return `${who} for sale, so ${names.length === 1 ? "it" : "they"} can only be booked up to ${fmt(forSaleLimit(today))}. Pick another vehicle or end the booking by then.`;
}

/** The vehicles for sale that a booking due back on `returnDate` can't have. Needs an admin client (fleet tables). */
export async function forSaleBlocked(admin: Client, returnDate: string, today = todaySA()): Promise<{ id: string; name: string }[]> {
  if (!returnDate || !pastForSaleLimit(returnDate, today)) return [];
  const { data, error } = await getForSaleVehicles(admin);
  if (error) return []; // before 470 / no Fleet: the database trigger is still the backstop
  return (data ?? []) as { id: string; name: string }[];
}
