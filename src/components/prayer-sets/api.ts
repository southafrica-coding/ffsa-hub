// Client calls to /api/prayer-sets/** and the normalisers for what comes back.
//
// Never shows server text: every failure becomes an ApiError with a code, and
// `errorText()` turns the code into one of our own sentences.

import {
  DEFAULT_POSITIONS,
  isEvaluationLevel,
  isWeekday,
  normaliseRange,
} from "./format";
import type {
  AnswerRow,
  Availability,
  AvailabilitySource,
  AwayRange,
  Grid,
  GridPerson,
  PendingRotation,
  Person,
  Position,
  Rotation,
  RotationDate,
  RotationStatus,
  Slot,
  SlotOption,
  SubCandidate,
  SubRequest,
  SubRequestStatus,
} from "./types";

export const API = "/api/prayer-sets";

export type ApiError = { code: string; status: number };
export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

/** Codes we have our own words for. Anything else falls back on the HTTP status. */
const CODE_TEXT: Record<string, string> = {
  not_open: "This form isn't open right now.",
  form_closed: "This form has closed. Ask Jaden if you still need to answer.",
  not_eligible: "You're not on the prayer set list for this rotation. Ask Jaden to add you.",
  not_on_list: "You're not on the prayer set list for this rotation. Ask Jaden to add you.",
  already_final: "This rotation is already final.",
  duplicate: "That person is already on the list.",
  duplicate_email: "Someone on the list already has that email.",
  already_claimed: "Someone has already claimed this request.",
  open_request_exists: "There's already an open sub request for this position.",
  invalid_position: "One of those positions isn't recognised.",
  invalid_dates: "Check the dates: each must be a Tuesday to Friday inside the rotation.",
  network: "Couldn't reach the Hub. Check your connection and try again.",
  bad_response: "The Hub sent back something unexpected. Try again in a moment.",
};

export function errorText(e: ApiError | null | undefined, what = "that"): string {
  if (!e) return "";
  if (CODE_TEXT[e.code]) return CODE_TEXT[e.code];
  switch (e.status) {
    case 401:
      return "Your session has ended. Sign in again to carry on.";
    case 403:
      return "You don't have access to do that.";
    case 404:
      return `Couldn't find ${what}. It may not be set up yet.`;
    case 409:
      return "Someone else changed this at the same time. Refresh and try again.";
    case 400:
    case 422:
      return "Some of those details weren't accepted. Check them and try again.";
    case 429:
      return "That's a lot of requests in a row. Wait a moment and try again.";
    default:
      return `Couldn't load ${what} right now. Try again in a moment.`;
  }
}

async function readCode(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as Record<string, unknown>;
    const c = body?.code ?? (typeof body?.error === "string" && /^[a-z_]{2,40}$/.test(body.error) ? body.error : null);
    return typeof c === "string" ? c : `http_${res.status}`;
  } catch {
    return `http_${res.status}`;
  }
}

export async function call<T = unknown>(
  path: string,
  init?: { method?: string; body?: unknown; signal?: AbortSignal }
): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(path.startsWith("/") ? path : `${API}/${path}`, {
      method: init?.method ?? "GET",
      headers: init?.body !== undefined ? { "content-type": "application/json" } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: init?.signal,
    });
  } catch {
    return { ok: false, error: { code: "network", status: 0 } };
  }
  if (!res.ok) return { ok: false, error: { code: await readCode(res), status: res.status } };
  if (res.status === 204) return { ok: true, data: null as T };
  try {
    return { ok: true, data: (await res.json()) as T };
  } catch {
    return { ok: false, error: { code: "bad_response", status: res.status } };
  }
}

/** Text endpoints (CSV, Markdown exports). */
export async function callText(path: string): Promise<ApiResult<string>> {
  try {
    const res = await fetch(path, { cache: "no-store" });
    if (!res.ok) return { ok: false, error: { code: await readCode(res), status: res.status } };
    return { ok: true, data: await res.text() };
  } catch {
    return { ok: false, error: { code: "network", status: 0 } };
  }
}

// ── Normalisers ────────────────────────────────────────────────────────────

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const bool = (v: unknown, d = false): boolean => (typeof v === "boolean" ? v : d);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** `{ key: [...] }`, `{ data: [...] }` or a bare array. */
export function listOf(body: unknown, ...keys: string[]): unknown[] {
  if (Array.isArray(body)) return body;
  const o = obj(body);
  for (const k of [...keys, "data", "items", "rows"]) if (Array.isArray(o[k])) return o[k] as unknown[];
  return [];
}

export function toPerson(v: unknown): Person | null {
  const o = obj(v);
  const id = str(o.id);
  const name = str(o.display_name) ?? str(o.name);
  if (!id || !name) return null;
  return {
    id,
    user_id: str(o.user_id),
    display_name: name,
    email: str(o.email),
    in_pco: bool(o.in_pco),
    eligible: bool(o.eligible, true),
    evaluation_level: isEvaluationLevel(o.evaluation_level) ? o.evaluation_level : null,
    cleared_positions: strs(o.cleared_positions),
    current_team: str(o.current_team),
    carry_over_notes: str(o.carry_over_notes),
  };
}

export function toDate(v: unknown): RotationDate | null {
  const o = obj(v);
  const id = str(o.id);
  const day = str(o.set_date);
  if (!id || !day || !isWeekday(o.weekday)) return null;
  return { id, set_date: day.slice(0, 10), weekday: o.weekday, colour: o.colour === "red" ? "red" : "blue" };
}

const STATUSES: RotationStatus[] = ["draft", "availability_open", "building", "final", "archived"];

export function toRotation(v: unknown): Rotation | null {
  const o = obj(v);
  const id = str(o.id);
  const name = str(o.name);
  if (!id || !name) return null;
  const dates = listOf(o.dates ?? o.rotation_dates, "dates")
    .map(toDate)
    .filter((d): d is RotationDate => !!d)
    .sort((a, b) => a.set_date.localeCompare(b.set_date));
  return {
    id,
    name,
    start_date: (str(o.start_date) ?? "").slice(0, 10),
    end_date: (str(o.end_date) ?? "").slice(0, 10),
    week1_colour: o.week1_colour === "red" ? "red" : "blue",
    status: STATUSES.includes(o.status as RotationStatus) ? (o.status as RotationStatus) : "draft",
    form_opens_at: str(o.form_opens_at),
    form_closes_at: str(o.form_closes_at),
    reminder_days_before: Array.isArray(o.reminder_days_before)
      ? (o.reminder_days_before as unknown[]).filter((n): n is number => typeof n === "number")
      : [3, 1],
    gate_enabled: bool(o.gate_enabled),
    finalized_at: str(o.finalized_at),
    dates,
    date_count: num(o.date_count) ?? dates.length,
  };
}

const SOURCES: AvailabilitySource[] = ["hub", "slack", "manual", "jaden_override"];

export function toAvailability(v: unknown): Availability | null {
  if (!v || typeof v !== "object") return null;
  const o = obj(v);
  return {
    can_serve: bool(o.can_serve, true),
    current_team: str(o.current_team),
    available_days: strs(o.available_days).filter(isWeekday),
    positions: strs(o.positions),
    away_note: str(o.away_note),
    away_ranges: (Array.isArray(o.away_ranges) ? o.away_ranges : [])
      .map(normaliseRange)
      .filter((r): r is AwayRange => !!r),
    frequency: str(o.frequency),
    occasional_mondays: bool(o.occasional_mondays),
    commitment_accepted: bool(o.commitment_accepted),
    concerns: str(o.concerns),
    source: SOURCES.includes(o.source as AvailabilitySource) ? (o.source as AvailabilitySource) : "hub",
    submitted_at: str(o.submitted_at),
  };
}

/** A row is either flat ({person_id, display_name, ..., availability}) or {person, availability}. */
export function toAnswerRow(v: unknown): AnswerRow | null {
  const o = obj(v);
  const p = Object.keys(obj(o.person)).length ? obj(o.person) : o;
  const id = str(o.person_id) ?? str(p.id);
  const name = str(p.display_name) ?? str(p.name);
  if (!id || !name) return null;
  return {
    person_id: id,
    display_name: name,
    email: str(p.email),
    linked: typeof p.linked === "boolean" ? p.linked : !!str(p.user_id),
    evaluation_level: isEvaluationLevel(p.evaluation_level) ? p.evaluation_level : null,
    cleared_positions: strs(p.cleared_positions),
    availability: toAvailability(o.availability ?? o.answer ?? null),
  };
}

export function toPositions(v: unknown): Position[] {
  const list = listOf(v, "positions")
    .map((x) => {
      const o = obj(x);
      const id = str(o.id);
      if (!id) return null;
      return {
        id,
        label: str(o.label) ?? id,
        is_optional: bool(o.is_optional),
        sort_order: num(o.sort_order) ?? 0,
      } satisfies Position;
    })
    .filter((p): p is Position => !!p);
  return (list.length ? list : DEFAULT_POSITIONS).slice().sort((a, b) => a.sort_order - b.sort_order);
}

export function toGrid(body: unknown): Grid {
  const o = obj(body);
  const slots = listOf(o.slots, "slots")
    .map((x) => {
      const s = obj(x);
      const id = str(s.id);
      const date_id = str(s.date_id);
      const position_id = str(s.position_id);
      if (!id || !date_id || !position_id) return null;
      return {
        id,
        date_id,
        section: s.section === "leading" ? "leading" : "band",
        position_id,
        slot_index: num(s.slot_index) ?? 1,
        person_id: str(s.person_id),
        is_open: bool(s.is_open),
        person_name: str(s.person_name),
      } satisfies Slot;
    })
    .filter((s): s is Slot => !!s);
  const people = listOf(o.people, "people")
    .map((x): GridPerson | null => {
      const p = obj(x);
      const id = str(p.id) ?? str(p.person_id);
      const name = str(p.display_name) ?? str(p.name);
      if (!id || !name) return null;
      const a = toAvailability(p.availability ?? null);
      return {
        id,
        display_name: name,
        evaluation_level: isEvaluationLevel(p.evaluation_level) ? p.evaluation_level : null,
        cleared_positions: strs(p.cleared_positions),
        availability: a
          ? { can_serve: a.can_serve, available_days: a.available_days, positions: a.positions, away_ranges: a.away_ranges }
          : null,
      };
    })
    .filter((p): p is GridPerson => !!p);
  const rot = obj(o.rotation);
  const dates = listOf(o.dates ?? rot.dates, "dates")
    .map(toDate)
    .filter((d): d is RotationDate => !!d)
    .sort((a, b) => a.set_date.localeCompare(b.set_date));
  const rawOptions = o.optionsBySlotId ?? o.options_by_slot_id ?? o.options;
  let options: Grid["options"] = null;
  if (rawOptions && typeof rawOptions === "object" && !Array.isArray(rawOptions)) {
    options = {};
    for (const [slotId, list] of Object.entries(rawOptions as Obj)) {
      options[slotId] = (Array.isArray(list) ? list : [])
        .map(toOption)
        .filter((x): x is SlotOption => !!x);
    }
  }
  return { dates, positions: toPositions(o.positions), slots, options, people };
}

/** A Builder / sub candidate. "Training" = cleared via an in-training seat qualification. */
function toOption(v: unknown): SlotOption | null {
  const o = obj(v);
  const id = str(o.person_id) ?? str(o.id);
  const name = str(o.display_name) ?? str(o.name);
  if (!id || !name) return null;
  return {
    person_id: id,
    display_name: name,
    evaluation_level: isEvaluationLevel(o.evaluation_level) ? o.evaluation_level : null,
    training: o.cleared_via === "in_training" || o.qualification === "in_training" || o.training === true,
  };
}

export function toCandidate(v: unknown): SubCandidate | null {
  return toOption(v);
}

const SUB_STATUSES: SubRequestStatus[] = ["open", "claimed", "filled", "cancelled"];

export function toSubRequest(v: unknown): SubRequest | null {
  const o = obj(v);
  const id = str(o.id);
  const slot = obj(o.slot);
  if (!id) return null;
  return {
    id,
    rotation_id: str(o.rotation_id) ?? "",
    slot_id: str(o.slot_id) ?? str(slot.slot_id) ?? str(slot.id) ?? "",
    status: SUB_STATUSES.includes(o.status as SubRequestStatus) ? (o.status as SubRequestStatus) : "open",
    reason: str(o.reason),
    set_date: (str(o.set_date) ?? str(slot.date) ?? str(slot.set_date))?.slice(0, 10) ?? null,
    position_id: str(o.position_id) ?? str(slot.position_id),
    requested_by_name: str(o.requested_by_name),
    person_name: str(o.person_name) ?? str(slot.person_name),
    claimed_by_name: str(o.claimed_by_name),
    created_at: str(o.created_at),
  };
}

/**
 * One rotation with its dates: GET /rotations/[id] ({ rotation, dates }).
 * Falls back on the list if that route isn't there.
 */
export async function fetchRotation(id: string): Promise<ApiResult<Rotation | null>> {
  const one = await call<Obj>(`${API}/rotations/${encodeURIComponent(id)}`);
  if (one.ok) {
    const body = obj(one.data);
    const rot = toRotation({ ...obj(body.rotation ?? body), dates: body.dates ?? obj(body.rotation).dates });
    return { ok: true, data: rot };
  }
  if (one.error.status !== 404 && one.error.status !== 405) return one;
  const list = await call(`${API}/rotations`);
  if (!list.ok) return list;
  return { ok: true, data: listOf(list.data, "rotations").map(toRotation).find((r) => r?.id === id) ?? null };
}

export function toPending(body: unknown): PendingRotation[] {
  return listOf(body, "pending", "rotations")
    .map((x) => {
      const o = obj(x);
      const id = str(o.rotation_id) ?? str(o.id);
      if (!id) return null;
      return {
        rotation_id: id,
        rotation_name: str(o.rotation_name) ?? str(o.name) ?? "Prayer set rotation",
        start_date: str(o.start_date),
        end_date: str(o.end_date),
        form_closes_at: str(o.form_closes_at),
      } satisfies PendingRotation;
    })
    .filter((p): p is PendingRotation => !!p);
}
