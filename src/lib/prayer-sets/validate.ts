// Request-body validation for the prayer-set API. Each parser returns either
// a clean value (only known keys, trimmed, typed) or a 400 message. Values
// mirror migrations 516–518's CHECK constraints.

import {
  AVAILABILITY_SOURCES,
  COLOURS,
  EVALUATION_LEVELS,
  MANAGER_AVAILABILITY_SOURCES,
  PRAYER_SET_WEEKDAYS,
  ROTATION_STATUSES,
  UUID_RE,
  type AvailabilitySource,
  type Colour,
  type EvaluationLevel,
  type ManagerAvailabilitySource,
  type RotationStatus,
} from "./constants";
import { isIsoDate, toDateRangeLiteral, type AwayRange, type RotationDateInput } from "./dates";

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const fail = (error: string) => ({ ok: false as const, error });

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
const has = (o: Record<string, unknown>, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Optional text: undefined = not sent, null/"" = clear, else trimmed ≤ max. */
function optText(o: Record<string, unknown>, key: string, max: number): Result<string | null | undefined> {
  if (!has(o, key)) return { ok: true, value: undefined };
  const v = o[key];
  if (v === null) return { ok: true, value: null };
  if (typeof v !== "string") return fail(`${key} must be text`);
  const t = v.trim();
  if (t.length > max) return fail(`${key} is too long (max ${max})`);
  return { ok: true, value: t === "" ? null : t };
}
function optBool(o: Record<string, unknown>, key: string): Result<boolean | undefined> {
  if (!has(o, key)) return { ok: true, value: undefined };
  if (typeof o[key] !== "boolean") return fail(`${key} must be true or false`);
  return { ok: true, value: o[key] as boolean };
}
function optStringList(
  o: Record<string, unknown>,
  key: string,
  allowed: ReadonlySet<string>,
  max = 20
): Result<string[] | undefined> {
  if (!has(o, key)) return { ok: true, value: undefined };
  const v = o[key];
  if (v === null) return { ok: true, value: [] };
  if (!Array.isArray(v) || v.length > max) return fail(`${key} must be a list`);
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== "string" || !allowed.has(x)) return fail(`${key}: unknown value ${String(x)}`);
    if (!out.includes(x)) out.push(x);
  }
  return { ok: true, value: out };
}

export function normaliseEmail(v: unknown): string | null | "invalid" {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return "invalid";
  const e = v.trim().toLowerCase();
  if (e === "") return null;
  if (e.length < 3 || e.length > 254 || e.indexOf("@") < 1 || /[\s\p{Cc}]/u.test(e)) return "invalid";
  return e;
}

// ── People ──────────────────────────────────────────────────────────────────

export type PersonFields = {
  display_name?: string;
  email?: string | null;
  user_id?: string | null;
  pco_person_id?: string | null;
  in_pco?: boolean;
  eligible?: boolean;
  evaluation_level?: EvaluationLevel | null;
  cleared_positions?: string[];
  current_team?: string | null;
  carry_over_notes?: string | null;
};

/**
 * One person's fields. `requireName` for a create. Only the keys sent are
 * returned, so a PATCH touches only what it names.
 */
export function parsePersonFields(
  raw: unknown,
  positionIds: ReadonlySet<string>,
  { requireName }: { requireName: boolean }
): Result<PersonFields> {
  if (!isObj(raw)) return fail("Expected a JSON object");
  const out: PersonFields = {};

  if (has(raw, "display_name") || requireName) {
    const n = raw.display_name;
    if (typeof n !== "string" || n.trim().length < 1 || n.trim().length > 120) {
      return fail("display_name is required (1–120 characters)");
    }
    out.display_name = n.trim().replace(/\s+/g, " ");
  }
  if (has(raw, "email")) {
    const e = normaliseEmail(raw.email);
    if (e === "invalid") return fail("email is not a valid address");
    out.email = e;
  }
  if (has(raw, "user_id")) {
    const u = raw.user_id;
    if (u !== null && (typeof u !== "string" || !UUID_RE.test(u))) return fail("user_id must be a Hub user id or null");
    out.user_id = (u as string | null) ?? null;
  }
  const pco = optText(raw, "pco_person_id", 64);
  if (!pco.ok) return pco;
  if (pco.value !== undefined) out.pco_person_id = pco.value;
  for (const k of ["in_pco", "eligible"] as const) {
    const b = optBool(raw, k);
    if (!b.ok) return b;
    if (b.value !== undefined) out[k] = b.value;
  }
  if (has(raw, "evaluation_level")) {
    const lvl = raw.evaluation_level;
    if (lvl !== null && (typeof lvl !== "string" || !(EVALUATION_LEVELS as readonly string[]).includes(lvl))) {
      return fail(`evaluation_level must be one of ${EVALUATION_LEVELS.join(", ")} or null`);
    }
    out.evaluation_level = (lvl as EvaluationLevel | null) ?? null;
  }
  const cleared = optStringList(raw, "cleared_positions", positionIds);
  if (!cleared.ok) return cleared;
  if (cleared.value !== undefined) out.cleared_positions = cleared.value;
  const team = optText(raw, "current_team", 60);
  if (!team.ok) return team;
  if (team.value !== undefined) out.current_team = team.value;
  const notes = optText(raw, "carry_over_notes", 4000);
  if (!notes.ok) return notes;
  if (notes.value !== undefined) out.carry_over_notes = notes.value;
  return { ok: true, value: out };
}

// ── Rotations ───────────────────────────────────────────────────────────────

function optTimestamp(o: Record<string, unknown>, key: string): Result<string | null | undefined> {
  if (!has(o, key)) return { ok: true, value: undefined };
  const v = o[key];
  if (v === null) return { ok: true, value: null };
  if (typeof v !== "string" || Number.isNaN(Date.parse(v))) return fail(`${key} must be an ISO timestamp`);
  return { ok: true, value: new Date(v).toISOString() };
}
function optReminderDays(o: Record<string, unknown>): Result<number[] | undefined> {
  if (!has(o, "reminder_days_before")) return { ok: true, value: undefined };
  const v = o.reminder_days_before;
  if (!Array.isArray(v) || v.length > 10) return fail("reminder_days_before must be a list of days");
  const out: number[] = [];
  for (const n of v) {
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 60) return fail("reminder_days_before: whole days 0–60");
    if (!out.includes(n)) out.push(n);
  }
  return { ok: true, value: out.sort((a, b) => b - a) };
}
function optDates(o: Record<string, unknown>, key: string): Result<RotationDateInput[] | undefined> {
  if (!has(o, key)) return { ok: true, value: undefined };
  const v = o[key];
  if (!Array.isArray(v)) return fail(`${key} must be a list`);
  const out: RotationDateInput[] = [];
  for (const d of v) {
    if (typeof d === "string") out.push({ date: d });
    else if (isObj(d) && typeof d.date === "string") {
      if (d.colour !== undefined && !(COLOURS as readonly string[]).includes(d.colour as string)) return fail(`Bad colour for ${d.date}`);
      out.push({ date: d.date, colour: d.colour as Colour | undefined });
    } else return fail(`${key} entries must be dates`);
  }
  return { ok: true, value: out };
}

export type RotationCreate = {
  name: string;
  start_date: string;
  end_date: string;
  week1_colour: Colour;
  form_opens_at: string | null;
  form_closes_at: string | null;
  reminder_days_before?: number[];
  gate_enabled: boolean;
  dates?: RotationDateInput[];
  skip_dates?: string[];
  slot_template?: unknown;
};

export function parseRotationCreate(raw: unknown): Result<RotationCreate> {
  if (!isObj(raw)) return fail("Expected a JSON object");
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (name.length < 1 || name.length > 120) return fail("name is required (1–120 characters)");
  if (!isIsoDate(raw.start_date) || !isIsoDate(raw.end_date)) return fail("start_date and end_date must be YYYY-MM-DD");
  if ((raw.end_date as string) < (raw.start_date as string)) return fail("end_date is before start_date");
  const colour = raw.week1_colour ?? "blue";
  if (typeof colour !== "string" || !(COLOURS as readonly string[]).includes(colour)) return fail("week1_colour must be blue or red");
  const opens = optTimestamp(raw, "form_opens_at");
  if (!opens.ok) return opens;
  const closes = optTimestamp(raw, "form_closes_at");
  if (!closes.ok) return closes;
  if (opens.value && closes.value && closes.value < opens.value) return fail("form_closes_at is before form_opens_at");
  const days = optReminderDays(raw);
  if (!days.ok) return days;
  const gate = optBool(raw, "gate_enabled");
  if (!gate.ok) return gate;
  const dates = optDates(raw, "dates");
  if (!dates.ok) return dates;
  let skip: string[] | undefined;
  if (has(raw, "skip_dates")) {
    if (!Array.isArray(raw.skip_dates) || !raw.skip_dates.every(isIsoDate)) return fail("skip_dates must be a list of dates");
    skip = raw.skip_dates as string[];
  }
  return {
    ok: true,
    value: {
      name,
      start_date: raw.start_date as string,
      end_date: raw.end_date as string,
      week1_colour: colour as Colour,
      form_opens_at: opens.value ?? null,
      form_closes_at: closes.value ?? null,
      reminder_days_before: days.value,
      // The availability gate is off until Jaden turns it on.
      gate_enabled: gate.value ?? false,
      dates: dates.value,
      skip_dates: skip,
      slot_template: raw.slot_template,
    },
  };
}

export type RotationPatch = {
  name?: string;
  start_date?: string;
  end_date?: string;
  week1_colour?: Colour;
  status?: RotationStatus;
  form_opens_at?: string | null;
  form_closes_at?: string | null;
  reminder_days_before?: number[];
  gate_enabled?: boolean;
  dates?: RotationDateInput[];
};

export function parseRotationPatch(raw: unknown): Result<RotationPatch> {
  if (!isObj(raw)) return fail("Expected a JSON object");
  const out: RotationPatch = {};
  if (has(raw, "name")) {
    const n = typeof raw.name === "string" ? raw.name.trim() : "";
    if (n.length < 1 || n.length > 120) return fail("name must be 1–120 characters");
    out.name = n;
  }
  for (const k of ["start_date", "end_date"] as const) {
    if (has(raw, k)) {
      if (!isIsoDate(raw[k])) return fail(`${k} must be YYYY-MM-DD`);
      out[k] = raw[k] as string;
    }
  }
  if (has(raw, "week1_colour")) {
    if (!(COLOURS as readonly string[]).includes(raw.week1_colour as string)) return fail("week1_colour must be blue or red");
    out.week1_colour = raw.week1_colour as Colour;
  }
  if (has(raw, "status")) {
    if (!(ROTATION_STATUSES as readonly string[]).includes(raw.status as string)) {
      return fail(`status must be one of ${ROTATION_STATUSES.join(", ")}`);
    }
    out.status = raw.status as RotationStatus;
  }
  const opens = optTimestamp(raw, "form_opens_at");
  if (!opens.ok) return opens;
  if (opens.value !== undefined) out.form_opens_at = opens.value;
  const closes = optTimestamp(raw, "form_closes_at");
  if (!closes.ok) return closes;
  if (closes.value !== undefined) out.form_closes_at = closes.value;
  const days = optReminderDays(raw);
  if (!days.ok) return days;
  if (days.value !== undefined) out.reminder_days_before = days.value;
  const gate = optBool(raw, "gate_enabled");
  if (!gate.ok) return gate;
  if (gate.value !== undefined) out.gate_enabled = gate.value;
  const dates = optDates(raw, "dates");
  if (!dates.ok) return dates;
  if (dates.value !== undefined) {
    if (dates.value.length === 0) return fail("dates cannot be empty");
    out.dates = dates.value;
  }
  if (Object.keys(out).length === 0) return fail("Nothing to update");
  return { ok: true, value: out };
}

// ── Availability ────────────────────────────────────────────────────────────

export type AvailabilityFields = {
  can_serve?: boolean;
  current_team?: string | null;
  available_days?: string[];
  positions?: string[];
  away_note?: string | null;
  away_ranges?: string[]; // daterange literals
  frequency?: string | null;
  occasional_mondays?: boolean;
  commitment_accepted?: boolean;
  concerns?: string | null;
};

const WEEKDAY_SET: ReadonlySet<string> = new Set(PRAYER_SET_WEEKDAYS);

export function parseAvailabilityFields(raw: unknown, positionIds: ReadonlySet<string>): Result<AvailabilityFields> {
  if (!isObj(raw)) return fail("Expected a JSON object");
  const out: AvailabilityFields = {};
  for (const k of ["can_serve", "occasional_mondays", "commitment_accepted"] as const) {
    const b = optBool(raw, k);
    if (!b.ok) return b;
    if (b.value !== undefined) out[k] = b.value;
  }
  const days = optStringList(raw, "available_days", WEEKDAY_SET, 4);
  if (!days.ok) return days;
  if (days.value !== undefined) out.available_days = PRAYER_SET_WEEKDAYS.filter((d) => days.value!.includes(d));
  const pos = optStringList(raw, "positions", positionIds);
  if (!pos.ok) return pos;
  if (pos.value !== undefined) out.positions = pos.value;
  for (const [k, max] of [
    ["current_team", 60],
    ["away_note", 1000],
    ["frequency", 120],
    ["concerns", 2000],
  ] as const) {
    const t = optText(raw, k, max);
    if (!t.ok) return t;
    if (t.value !== undefined) out[k] = t.value;
  }
  if (has(raw, "away_ranges")) {
    const v = raw.away_ranges;
    if (v !== null && (!Array.isArray(v) || v.length > 20)) return fail("away_ranges must be a list (max 20)");
    const ranges: AwayRange[] = [];
    for (const r of (v as unknown[] | null) ?? []) {
      const from = isObj(r) ? r.from : undefined;
      const to = isObj(r) ? (r.to ?? r.from) : undefined;
      if (!isIsoDate(from) || !isIsoDate(to) || to < from) return fail("away_ranges entries need from ≤ to (YYYY-MM-DD)");
      ranges.push({ from, to });
    }
    out.away_ranges = ranges.map(toDateRangeLiteral);
  }
  return { ok: true, value: out };
}

export function parseManagerSource(raw: unknown): Result<ManagerAvailabilitySource> {
  if (typeof raw !== "string" || !(MANAGER_AVAILABILITY_SOURCES as readonly string[]).includes(raw)) {
    return fail(`source must be one of ${MANAGER_AVAILABILITY_SOURCES.join(", ")}`);
  }
  return { ok: true, value: raw as ManagerAvailabilitySource };
}

export function isAvailabilitySource(v: unknown): v is AvailabilitySource {
  return typeof v === "string" && (AVAILABILITY_SOURCES as readonly string[]).includes(v);
}

// ── Slots & sub requests ────────────────────────────────────────────────────

export type SlotPatch = { person_id?: string | null; is_open?: boolean };
export function parseSlotPatch(raw: unknown): Result<SlotPatch> {
  if (!isObj(raw)) return fail("Expected a JSON object");
  const out: SlotPatch = {};
  if (has(raw, "person_id")) {
    const p = raw.person_id;
    if (p !== null && (typeof p !== "string" || !UUID_RE.test(p))) return fail("person_id must be a person id or null");
    out.person_id = (p as string | null) ?? null;
  }
  const open = optBool(raw, "is_open");
  if (!open.ok) return open;
  if (open.value !== undefined) out.is_open = open.value;
  if (Object.keys(out).length === 0) return fail("Send person_id and/or is_open");
  return { ok: true, value: out };
}

export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}
