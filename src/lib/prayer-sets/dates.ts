// Date helpers for prayer-set rotations. All dates are plain calendar days
// (YYYY-MM-DD) and all arithmetic is done in UTC so the server's zone never
// shifts a day. "Today" for the reminder job is the South African day.

import {
  COLOURS,
  ISO_DATE_RE,
  ISO_WEEKDAY_NAMES,
  MAX_ROTATION_DATES,
  PRAYER_SET_WEEKDAYS,
  type Colour,
  type IsoWeekdayName,
  type PrayerSetWeekday,
} from "./constants";

const DAY_MS = 86_400_000;

/** A real calendar date in YYYY-MM-DD form (rejects 2026-02-30). */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function utc(date: string): number {
  return Date.parse(`${date}T00:00:00Z`);
}

export function addDays(date: string, days: number): string {
  return new Date(utc(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from a to b (b − a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((utc(b) - utc(a)) / DAY_MS);
}

/** 'mon' … 'sun' — the same mapping as 517's weekday CHECK (isodow). */
export function weekdayOf(date: string): IsoWeekdayName {
  const js = new Date(utc(date)).getUTCDay(); // Sun = 0
  return ISO_WEEKDAY_NAMES[(js + 6) % 7];
}

export function isSetWeekday(day: string): day is PrayerSetWeekday {
  return (PRAYER_SET_WEEKDAYS as readonly string[]).includes(day);
}

/** The Monday of the ISO week a date falls in. */
export function mondayOf(date: string): string {
  const js = new Date(utc(date)).getUTCDay();
  return addDays(date, -((js + 6) % 7));
}

export function otherColour(c: Colour): Colour {
  return c === "blue" ? "red" : "blue";
}

/** The calendar day in Johannesburg (UTC+2, no DST) for an instant. */
export function sastDate(at: Date | string | number): string {
  const ms = at instanceof Date ? at.getTime() : typeof at === "number" ? at : Date.parse(at);
  return new Date(ms + 2 * 3600 * 1000).toISOString().slice(0, 10);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Tue 12 Jan 2027" */
export function dateLabel(date: string): string {
  const d = new Date(utc(date));
  const wd = weekdayOf(date);
  return `${wd.charAt(0).toUpperCase()}${wd.slice(1)} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
/** "12 Jan" */
export function shortDateLabel(date: string): string {
  const d = new Date(utc(date));
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export type RotationDateInput = { date: string; colour?: Colour };
export type PlannedDate = { set_date: string; weekday: PrayerSetWeekday; colour: Colour };

/**
 * The set dates of a rotation, each with its colour.
 *
 * - `dates` given: exactly those dates ("only schedule the dates Jaden gives").
 * - otherwise: every Tue–Fri from start to end, minus `skip_dates`.
 *
 * Colour: week 1 (the ISO week of the first set date) is `week1Colour`, and
 * the colour alternates with every week that HAS sets — so a skipped week
 * (In-House Week) does not break the Blue/Red alternation. A per-date
 * `colour` overrides that.
 */
export function planRotationDates(args: {
  start_date: string;
  end_date: string;
  week1_colour: Colour;
  dates?: RotationDateInput[];
  skip_dates?: string[];
}): { ok: true; dates: PlannedDate[] } | { ok: false; error: string } {
  const { start_date, end_date, week1_colour } = args;
  if (!isIsoDate(start_date) || !isIsoDate(end_date)) return { ok: false, error: "start_date and end_date must be YYYY-MM-DD" };
  if (end_date < start_date) return { ok: false, error: "end_date is before start_date" };
  if (!(COLOURS as readonly string[]).includes(week1_colour)) return { ok: false, error: "week1_colour must be blue or red" };

  let picked: RotationDateInput[];
  if (args.dates && args.dates.length > 0) {
    picked = args.dates;
    for (const d of picked) {
      if (!isIsoDate(d.date)) return { ok: false, error: `Not a date: ${String(d.date)}` };
      if (d.date < start_date || d.date > end_date) return { ok: false, error: `${d.date} is outside the rotation` };
      if (!isSetWeekday(weekdayOf(d.date))) return { ok: false, error: `${d.date} is not a Tuesday–Friday` };
      if (d.colour !== undefined && !(COLOURS as readonly string[]).includes(d.colour)) {
        return { ok: false, error: `Bad colour for ${d.date}` };
      }
    }
  } else {
    const skip = new Set(args.skip_dates ?? []);
    for (const s of skip) if (!isIsoDate(s)) return { ok: false, error: `Not a date: ${String(s)}` };
    const span = daysBetween(start_date, end_date);
    if (span > 366) return { ok: false, error: "A rotation can span at most a year" };
    picked = [];
    for (let i = 0; i <= span; i += 1) {
      const d = addDays(start_date, i);
      if (isSetWeekday(weekdayOf(d)) && !skip.has(d)) picked.push({ date: d });
    }
  }

  const unique = new Map<string, RotationDateInput>();
  for (const d of picked) unique.set(d.date, d);
  const sorted = [...unique.values()].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length === 0) return { ok: false, error: "The rotation has no set dates" };
  if (sorted.length > MAX_ROTATION_DATES) return { ok: false, error: `At most ${MAX_ROTATION_DATES} set dates` };

  const weekOrder = [...new Set(sorted.map((d) => mondayOf(d.date)))];
  return {
    ok: true,
    dates: sorted.map((d) => {
      const weekIndex = weekOrder.indexOf(mondayOf(d.date));
      const auto = weekIndex % 2 === 0 ? week1_colour : otherColour(week1_colour);
      return { set_date: d.date, weekday: weekdayOf(d.date) as PrayerSetWeekday, colour: d.colour ?? auto };
    }),
  };
}

// ── daterange[] (away_ranges) ───────────────────────────────────────────────
// PostgREST hands a daterange back as its canonical text, e.g. "[2027-01-26,2027-01-30)"
// (daterange is canonicalised to [inclusive, exclusive)). The API speaks
// inclusive { from, to } pairs and writes "[from,to]", which Postgres
// canonicalises on the way in.

export type AwayRange = { from: string; to: string };

/** Parse one daterange literal to an inclusive { from, to }. null for empty / unbounded / junk. */
export function parseDateRange(literal: unknown): AwayRange | null {
  if (typeof literal !== "string") return null;
  const m = /^([[(])\s*"?(\d{4}-\d{2}-\d{2})?"?\s*,\s*"?(\d{4}-\d{2}-\d{2})?"?\s*([\])])$/.exec(literal.trim());
  if (!m) return null;
  const [, lb, lo, hi, ub] = m;
  if (!lo || !hi) return null;
  const from = lb === "[" ? lo : addDays(lo, 1);
  const to = ub === "]" ? hi : addDays(hi, -1);
  return to >= from ? { from, to } : null;
}

export function toDateRangeLiteral(r: AwayRange): string {
  return `[${r.from},${r.to}]`;
}

export function isAwayOn(ranges: unknown, date: string): boolean {
  if (!Array.isArray(ranges)) return false;
  return ranges.some((lit) => {
    const r = typeof lit === "string" ? parseDateRange(lit) : null;
    return !!r && r.from <= date && date <= r.to;
  });
}
