import { addDays, daysBetween, isIsoDate, saHolidayName, weekdayOf } from "@/lib/people-manager/days";

export interface SaHolidayItem {
  day: string;
  name: string;
  shortDate: string;
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function formatHolidayShortDate(isoDate: string): string {
  if (!isIsoDate(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return SHORT_DAYS[dt.getUTCDay()] + " " + d + " " + SHORT_MONTHS[m - 1];
}

/** Every South African public holiday in [start, end] inclusive (capped at 366 days). */
export function getHolidaysInRange(start: string, end: string): SaHolidayItem[] {
  if (!isIsoDate(start) || !isIsoDate(end) || end < start) return [];
  if (daysBetween(start, end) > 366) return [];
  const items: SaHolidayItem[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const name = saHolidayName(d);
    if (name) items.push({ day: d, name, shortDate: formatHolidayShortDate(d) });
  }
  return items;
}

/** The next `count` South African public holidays on or after `fromIsoDate`. */
export function getUpcomingSaHolidays(fromIsoDate: string, count = 4): SaHolidayItem[] {
  if (!isIsoDate(fromIsoDate) || count <= 0) return [];
  const items: SaHolidayItem[] = [];
  let cursor = fromIsoDate;
  for (let i = 0; i < 400 && items.length < count; i += 1) {
    const name = saHolidayName(cursor);
    if (name) items.push({ day: cursor, name, shortDate: formatHolidayShortDate(cursor) });
    cursor = addDays(cursor, 1);
  }
  // If the list ends on a Sunday holiday, keep the Monday it is observed on as well.
  const last = items[items.length - 1];
  if (last && weekdayOf(last.day) === 0) {
    const monday = addDays(last.day, 1);
    const name = saHolidayName(monday);
    if (name) items.push({ day: monday, name, shortDate: formatHolidayShortDate(monday) });
  }
  return items;
}
