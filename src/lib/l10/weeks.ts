// Scorecard weeks are Mondays on the SAST calendar (416: week_start is a Monday,
// "Monday (SAST calendar date) of the scorecard week").

import { addIsoDays, saTodayIso } from "@/lib/departments/quarter";

/** The Monday of the SAST week that holds `now`. */
export function currentScorecardWeek(now: Date = new Date()): string {
  const today = saTodayIso(now);
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addIsoDays(today, -((dow + 6) % 7));
}

/** The Monday on or before a SAST calendar date. */
export function mondayOnOrBefore(isoDate: string): string {
  const dow = new Date(`${isoDate}T00:00:00Z`).getUTCDay();
  return addIsoDays(isoDate, -((dow + 6) % 7));
}

/** `weeks` Mondays ending at (and including) `endWeek`, oldest first. */
export function rollingWeeks(endWeek: string, weeks: number): string[] {
  return Array.from({ length: weeks }, (_, i) => addIsoDays(endWeek, -7 * (weeks - 1 - i)));
}

/** SAST calendar date of a timestamp, as YYYY-MM-DD. */
export function sastDate(timestamp: string): string {
  return saTodayIso(new Date(timestamp));
}
