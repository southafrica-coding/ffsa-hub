/** Civil dates for Missio Sundays, in Africa/Johannesburg. */

export const SUNDAY_FEEDBACK_TZ = "Africa/Johannesburg";

export function civilDateInZone(now = new Date(), timeZone = SUNDAY_FEEDBACK_TZ): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("year")}-${pick("month")}-${pick("day")}`;
}

function weekdayInZone(now: Date, timeZone: string): number {
  const label = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(now);
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const index = days.indexOf(label);
  return index === -1 ? 0 : index;
}

/**
 * The most recent Sunday on or before `now` in the zone.
 * If today is Sunday, that is last Sunday (the service happening today).
 */
export function lastSundayOnOrBefore(now = new Date(), timeZone = SUNDAY_FEEDBACK_TZ): string {
  const iso = civilDateInZone(now, timeZone);
  const offset = weekdayInZone(now, timeZone);
  return addDaysIso(iso, -offset);
}

export function addDaysIso(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const utc = new Date(Date.UTC(year!, month! - 1, day! + days));
  return utc.toISOString().slice(0, 10);
}

/** Mockup style: "Sunday 29 November". */
export function formatServiceDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  if (!year || !month || !day) return isoDate;
  const utc = new Date(Date.UTC(year, month - 1, day));
  const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(utc);
  const rest = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(utc);
  return `${weekday} ${rest}`;
}
