// Labels, dates and small pure helpers for prayer set scheduling.

import type {
  AwayRange,
  Colour,
  EvaluationLevel,
  Position,
  RotationDate,
  RotationStatus,
  Weekday,
} from "./types";

/** The eight seeded positions (516). Used when an endpoint doesn't send them. */
export const DEFAULT_POSITIONS: Position[] = [
  { id: "worship_leader", label: "Worship Leader", is_optional: false, sort_order: 10 },
  { id: "vocals", label: "Vocals", is_optional: false, sort_order: 20 },
  { id: "acoustic", label: "Acoustic Guitar", is_optional: false, sort_order: 30 },
  { id: "keys", label: "Keys", is_optional: false, sort_order: 40 },
  { id: "bass_guitar", label: "Bass Guitar", is_optional: true, sort_order: 50 },
  { id: "cajon", label: "Cajon", is_optional: false, sort_order: 60 },
  { id: "md", label: "MD", is_optional: false, sort_order: 70 },
  { id: "violin", label: "Violin", is_optional: true, sort_order: 80 },
];

/** Thursday is Worship in the Word: worship leader, vocals and keys only. */
export const THURSDAY_POSITIONS = new Set(["worship_leader", "vocals", "keys"]);

export function positionLabel(id: string, positions: Position[] = DEFAULT_POSITIONS): string {
  return positions.find((p) => p.id === id)?.label ?? DEFAULT_POSITIONS.find((p) => p.id === id)?.label ?? id;
}

export const EVALUATION_LEVELS: { value: EvaluationLevel; label: string; short: string }[] = [
  { value: "devo", label: "Devo sets", short: "Devo" },
  { value: "prayer_set", label: "Prayer sets", short: "Prayer set" },
  { value: "ministry_night", label: "Ministry Nights", short: "Ministry Night" },
  { value: "event", label: "Events", short: "Events" },
];

export function levelLabel(level: string | null | undefined, form: "label" | "short" = "label"): string {
  const hit = EVALUATION_LEVELS.find((l) => l.value === level);
  return hit ? hit[form] : "No level";
}

export function isEvaluationLevel(v: unknown): v is EvaluationLevel {
  return typeof v === "string" && EVALUATION_LEVELS.some((l) => l.value === v);
}

export const WEEKDAYS: { value: Weekday; label: string; short: string }[] = [
  { value: "tue", label: "Tuesday", short: "Tue" },
  { value: "wed", label: "Wednesday", short: "Wed" },
  { value: "thu", label: "Thursday", short: "Thu" },
  { value: "fri", label: "Friday", short: "Fri" },
];

export function isWeekday(v: unknown): v is Weekday {
  return v === "tue" || v === "wed" || v === "thu" || v === "fri";
}

export const COLOURS: { value: Colour; label: string }[] = [
  { value: "blue", label: "Blue" },
  { value: "red", label: "Red" },
];

/** Dot colours for Blue / Red teams. */
export const COLOUR_DOT: Record<Colour, string> = { blue: "#2B5BD7", red: "#C8322B" };

/** The eight teams, plus "not on one yet". Stored as plain text in current_team. */
export const TEAM_OPTIONS: string[] = [
  ...COLOURS.flatMap((c) => WEEKDAYS.map((d) => `${c.label} ${d.label}`)),
  "Not on a team yet",
];

export const FREQUENCY_OPTIONS: string[] = [
  "Once a week",
  "More than once a week",
  "Every other week",
  "Once a month",
  "Only as a sub",
];

export const STATUS_LABEL: Record<RotationStatus, string> = {
  draft: "Draft",
  availability_open: "Form open",
  building: "Building",
  final: "Final",
  archived: "Archived",
};

export const STATUS_TONE: Record<RotationStatus, "good" | "warn" | "quiet"> = {
  draft: "quiet",
  availability_open: "warn",
  building: "warn",
  final: "good",
  archived: "quiet",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DOW_KEY: (Weekday | null)[] = [null, null, "tue", "wed", "thu", "fri", null];

/** Parse YYYY-MM-DD as a UTC date (no time-zone drift). */
export function parseDay(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function toIsoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(iso: string, n: number): string {
  const d = parseDay(iso);
  if (!d) return iso;
  d.setUTCDate(d.getUTCDate() + n);
  return toIsoDay(d);
}

/** "Tue 12 Jan" */
export function fmtDay(iso: string | null | undefined): string {
  const d = iso ? parseDay(iso) : null;
  if (!d) return "—";
  return `${DOW[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** "12 Jan 2027" */
export function fmtDate(iso: string | null | undefined): string {
  const d = iso ? parseDay(iso) : null;
  if (!d) return "—";
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "12 Jan – 5 Feb 2027" */
export function fmtRange(start: string | null | undefined, end: string | null | undefined): string {
  const a = start ? parseDay(start) : null;
  const b = end ? parseDay(end) : null;
  if (!a || !b) return fmtDate(start ?? end);
  const left =
    a.getUTCFullYear() === b.getUTCFullYear()
      ? `${a.getUTCDate()} ${MONTHS[a.getUTCMonth()]}`
      : fmtDate(start);
  return `${left} – ${fmtDate(end)}`;
}

/** A timestamptz shown in South African time: "11 Dec, 14:05". */
export function fmtWhen(ts: string | null | undefined): string {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-ZA", {
    timeZone: "Africa/Johannesburg",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** timestamptz -> the value a <input type="date"> wants (SA date). */
export function tsToDayInput(ts: string | null | undefined): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });
}

/** A date input value -> a timestamptz at SA start (opens) or end (closes) of day. */
export function dayInputToTs(day: string, edge: "start" | "end"): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  return `${day}T${edge === "start" ? "00:00:00" : "23:59:59"}+02:00`;
}

/**
 * Every Tue–Fri date between start and end, coloured by week. Week 1 is the
 * Monday-to-Sunday week holding `start`; colours alternate each week after.
 */
export function generateRotationDates(
  start: string,
  end: string,
  week1: Colour
): Omit<RotationDate, "id">[] {
  const a = parseDay(start);
  const b = parseDay(end);
  if (!a || !b || b < a) return [];
  const out: Omit<RotationDate, "id">[] = [];
  const firstMonday = new Date(a);
  firstMonday.setUTCDate(a.getUTCDate() - ((a.getUTCDay() + 6) % 7));
  const cur = new Date(a);
  let guard = 0;
  while (cur <= b && guard++ < 400) {
    const key = DOW_KEY[cur.getUTCDay()];
    if (key) {
      const week = Math.floor((cur.getTime() - firstMonday.getTime()) / (7 * 86400000));
      const colour: Colour = week % 2 === 0 ? week1 : week1 === "blue" ? "red" : "blue";
      out.push({ set_date: toIsoDay(cur), weekday: key, colour });
    }
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return out;
}

/** Monday of the week holding this date (YYYY-MM-DD). */
export function weekOf(iso: string): string {
  const d = parseDay(iso);
  if (!d) return iso;
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return toIsoDay(d);
}

export function isAwayOn(ranges: AwayRange[] | null | undefined, day: string): boolean {
  return (ranges ?? []).some((r) => r.start <= day && day <= r.end);
}

/**
 * Accepts the shapes a daterange can arrive in: {start,end}, {lower,upper},
 * or Postgres text "[2027-01-26,2027-01-30)". Always returns inclusive days.
 */
export function normaliseRange(v: unknown): AwayRange | null {
  if (typeof v === "string") {
    const m = /^([[(])\s*(\d{4}-\d{2}-\d{2})?\s*,\s*(\d{4}-\d{2}-\d{2})?\s*([\])])$/.exec(v.trim());
    if (!m || !m[2] || !m[3]) return null;
    const start = m[1] === "(" ? addDays(m[2], 1) : m[2];
    const end = m[4] === ")" ? addDays(m[3], -1) : m[3];
    return end >= start ? { start, end } : null;
  }
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const start = (o.start ?? o.lower ?? o.from) as unknown;
    const end = (o.end ?? o.upper ?? o.to) as unknown;
    if (typeof start === "string" && typeof end === "string") {
      return { start: start.slice(0, 10), end: end.slice(0, 10) };
    }
  }
  return null;
}

// ── CSV (the MASTER evaluation sheet export) ───────────────────────────────

/** A small RFC 4180 parser: quotes, escaped quotes, CRLF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** "Prayer sets", "prayer set", "PS", "Ministry Night" ... -> a level value. */
export function levelFromText(raw: string): EvaluationLevel | null {
  const t = raw.trim().toLowerCase().replace(/[^a-z]/g, "");
  if (!t) return null;
  if (t.startsWith("devo")) return "devo";
  if (t.startsWith("prayer") || t === "ps") return "prayer_set";
  if (t.startsWith("ministry") || t === "mn") return "ministry_night";
  if (t.startsWith("event")) return "event";
  return null;
}

/** "Worship leader; Keys / BV" -> ["worship_leader", "keys", "vocals"]. Unknown words are dropped. */
export function positionsFromText(raw: string): string[] {
  const out = new Set<string>();
  for (const part of raw.split(/[;,/|+&]| and /i)) {
    const t = part.trim().toLowerCase();
    if (!t) continue;
    if (/^(wl|worship ?lead(er|ing)?|lead(er)?)$/.test(t)) out.add("worship_leader");
    else if (/^(vocals?|bv|bvs|backing vocals?|singer|voice)$/.test(t)) out.add("vocals");
    else if (/^(acoustic( guitar)?|ag|guitar)$/.test(t)) out.add("acoustic");
    else if (/^(keys|piano|keyboard)$/.test(t)) out.add("keys");
    else if (/^(bass( guitar)?)$/.test(t)) out.add("bass_guitar");
    else if (/^(cajon|cajón|drums?|percussion)$/.test(t)) out.add("cajon");
    else if (/^(md|music director)$/.test(t)) out.add("md");
    else if (/^(violin|strings?)$/.test(t)) out.add("violin");
  }
  return [...out];
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
