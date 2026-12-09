// The hold after an International Team booking (Gideon, 24 Nov 2026): the vehicles are
// kept back for 3 working days after the due-back day, for the post-rental inspection and
// a full valet wash. Working days are Mon–Fri, not South African public holidays and not
// in the holiday break (closures.ts, Gideon 1 Dec 2026); weekends and holidays inside that
// stretch are held too. But during the break the hold doesn't block another team's
// booking: "if another team needs vehicles during the break they should be able to take
// them". The Vehicle Coordinator can release a hold, with a note saying why.
//
// The hold isn't stored: it follows from the booking's purpose and due-back day, so an
// early return or a date change moves it. Migration 470's vehicle_hold_end() is the same
// arithmetic for the calendar counts; hold.test.ts keeps the two in step. Every function
// takes the closures (loadClosures); without them it behaves as before the break existed.

import { inClosure, isOpenDay, type Closure } from "./closures";

export const HOLD_PURPOSE = "international_team";
export const HOLD_WORKING_DAYS = 3;

const shift = (iso: string, days: number) => {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
/** The last held day: the 3rd working day (Mon–Fri, not a public holiday, not in the break) after the due-back day. */
export function holdEnd(returnDate: string, closures: Closure[] = []): string {
  let d = returnDate;
  for (let n = 0, i = 0; n < HOLD_WORKING_DAYS && i < 400; i++) {
    d = shift(d, 1);
    if (isOpenDay(d, closures)) n++;
  }
  return d;
}

/** Further than a hold can run past the due-back day (a hold that meets the holiday break runs past it). */
export const HOLD_MAX_DAYS = 60;

export type HoldFields = {
  purpose?: string | null;
  return_date: string;
  hold_released_at?: string | null;
};

export const hasHold = (b: HoldFields) => b.purpose === HOLD_PURPOSE && !b.hold_released_at && !!b.return_date;

/** The held days after the due-back day, or null when the booking has no hold. */
export function holdDays(b: HoldFields, closures: Closure[] = []): { from: string; to: string } | null {
  return hasHold(b) ? { from: shift(b.return_date, 1), to: holdEnd(b.return_date, closures) } : null;
}

/** Is a held day blocking? Not when it's in the break: other teams can take the vehicles then. */
export const holdBlocks = (day: string, closures: Closure[] = []) => !inClosure(day, closures);

/**
 * The last day a new booking keeps its vehicles, for its own clash check: the due-back
 * day, or the end of its hold. A hold that runs into the break stops blocking there, so
 * the check runs to the day before the break.
 */
export function blockEnd(b: HoldFields, closures: Closure[] = []): string {
  const held = holdDays(b, closures);
  if (!held) return b.return_date;
  let end = b.return_date;
  for (let d = held.from; d <= held.to; d = shift(d, 1)) {
    if (!holdBlocks(d, closures)) break;
    end = d;
  }
  return end;
}

/** Booking statuses whose vehicles are taken: a hold also outlasts completion. */
export const LIVE_STATUSES = ["pending", "approved"];
export const HOLD_STATUSES = ["pending", "approved", "completed"];

/**
 * Does this booking keep its vehicles on any day of [from, to]? A pending or approved
 * booking does from collection to the due-back day; an International Team booking also
 * through its hold, and still after it's been completed (the valet may not be done yet).
 */
export function blocksWindow(
  b: HoldFields & { status: string; checkout_date: string },
  from: string,
  to: string,
  closures: Closure[] = []
): boolean {
  if (b.checkout_date > to) return false;
  if (LIVE_STATUSES.includes(b.status) && b.return_date >= from) return true;
  const held = HOLD_STATUSES.includes(b.status) ? holdDays(b, closures) : null;
  if (!held || held.from > to || held.to < from) return false;
  // Held on some day of the window that isn't in the break.
  const a = held.from > from ? held.from : from;
  const z = held.to < to ? held.to : to;
  for (let d = a; d <= z; d = shift(d, 1)) if (holdBlocks(d, closures)) return true;
  return false;
}

/** The earliest due-back day whose hold can still reach `from`. */
export const holdLookback = (from: string) => shift(from, -HOLD_MAX_DAYS);
