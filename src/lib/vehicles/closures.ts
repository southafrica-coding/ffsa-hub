// When FFSA is closed (Gideon, 1 Dec 2026): weekends, South African public holidays and the
// holiday break (this year Fri 11 Dec – Sun 10 Jan). Break dates live in
// fleet_settings.closures, edited in Fleet → Settings; migration 470's ffsa_in_closure()
// and ffsa_working_day() are the same rules in SQL.
//
// What closure days change: the International Team hold counts only working days, and
// doesn't block other bookings during the break; Fleet's routine checks, workshop bookings
// and 07:00 reminder skip them; the coordinator's own booking messages wait for the next
// working day. Bookings themselves are never affected.

// Pure, so client components and the Fleet rules can use it; loadClosures() is in
// closures-load.ts (server only).

import { isSaPublicHoliday } from "./sa-holidays";

export interface Closure {
  from: string;
  to: string;
  label?: string;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const shift = (iso: string, days: number) => {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Closures from settings, checked: bad entries are dropped, not fatal. */
export function parseClosures(raw: unknown): Closure[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((c): c is Closure => !!c && typeof c === "object" && ISO.test((c as Closure).from) && ISO.test((c as Closure).to) && (c as Closure).from <= (c as Closure).to)
    .map((c) => ({ from: c.from, to: c.to, label: typeof c.label === "string" && c.label.trim() ? c.label.trim().slice(0, 60) : "Holiday break" }));
}

/** The closure a day falls in, if any. */
export const closureOn = (day: string, closures: Closure[] = []): Closure | null => closures.find((c) => day >= c.from && day <= c.to) ?? null;
export const inClosure = (day: string, closures: Closure[] = []) => !!closureOn(day, closures);

/** A working day: Mon–Fri, not a public holiday, not in a closure. */
export function isOpenDay(day: string, closures: Closure[] = []): boolean {
  const w = new Date(day + "T00:00:00Z").getUTCDay();
  return w !== 0 && w !== 6 && !isSaPublicHoliday(day) && !inClosure(day, closures);
}

/** Why a weekday is closed: "Public holiday" or the closure's label; null when open or a weekend. */
export function closedReason(day: string, closures: Closure[] = []): string | null {
  const c = closureOn(day, closures);
  if (c) return c.label || "Holiday break";
  return isSaPublicHoliday(day) ? "Public holiday" : null;
}

/** The first working day on or after `day`. */
export function nextOpenDay(day: string, closures: Closure[] = []): string {
  let d = day;
  for (let i = 0; i < 400 && !isOpenDay(d, closures); i++) d = shift(d, 1);
  return d;
}

/** The last working day before `day`. */
export function previousOpenDay(day: string, closures: Closure[] = []): string {
  let d = shift(day, -1);
  for (let i = 0; i < 400 && !isOpenDay(d, closures); i++) d = shift(d, -1);
  return d;
}
