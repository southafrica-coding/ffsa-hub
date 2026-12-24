// Request parsing for the L10 v2 APIs (milestones, cascading messages, query
// windows). Same style as lib/l10/validate: parsers return exactly what is
// written or filtered, and unknown fields are refused.

import { isIsoDate, isUuid } from "@/lib/departments/validate";
import type { Parsed, Row } from "./validate";
import {
  HISTORY_LIMIT_DEFAULT,
  HISTORY_LIMIT_MAX,
  L10_CASCADING_BATCH_MAX,
  L10_CASCADING_MESSAGE_MAX,
  L10_MILESTONE_TITLE_MAX,
  SCORECARD_WEEKS_DEFAULT,
  SCORECARD_WEEKS_MAX,
  SCORECARD_WEEKS_MIN,
} from "./v2-types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function title(value: unknown): Parsed<string> {
  if (typeof value !== "string" || value.trim() === "") return { ok: false, error: "title is required" };
  const t = value.trim();
  if (t.length > L10_MILESTONE_TITLE_MAX) return { ok: false, error: `title must be ${L10_MILESTONE_TITLE_MAX} characters or fewer` };
  return { ok: true, value: t };
}

function dueOn(value: unknown): Parsed<string | null> {
  if (value === null || value === undefined) return { ok: true, value: null };
  return typeof value === "string" && isIsoDate(value) ? { ok: true, value } : { ok: false, error: "due_on must be a YYYY-MM-DD date" };
}

function sortOrder(value: unknown): Parsed<number> {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 10000
    ? { ok: true, value }
    : { ok: false, error: "sort_order must be a whole number from 0 to 10000" };
}

/** POST body: { title, due_on?, done?, sort_order? }. */
export function parseMilestoneCreate(body: unknown): Parsed<Row> {
  if (!isRecord(body)) return { ok: false, error: "Body must be a JSON object" };
  for (const key of Object.keys(body)) {
    if (!["title", "due_on", "done", "sort_order"].includes(key)) return { ok: false, error: `Unknown field: ${key}` };
  }
  const t = title(body.title);
  if (!t.ok) return t;
  const d = dueOn(body.due_on);
  if (!d.ok) return d;
  if (body.done !== undefined && typeof body.done !== "boolean") return { ok: false, error: "done must be true or false" };
  const out: Row = { title: t.value, due_on: d.value, done: body.done === true };
  if (body.sort_order !== undefined) {
    const s = sortOrder(body.sort_order);
    if (!s.ok) return s;
    out.sort_order = s.value;
  }
  return { ok: true, value: out };
}

/** PATCH body: any of { title, due_on, done, sort_order }. */
export function parseMilestonePatch(body: unknown): Parsed<Row> {
  if (!isRecord(body)) return { ok: false, error: "Body must be a JSON object" };
  const out: Row = {};
  for (const key of Object.keys(body)) {
    if (key === "title") {
      const t = title(body.title);
      if (!t.ok) return t;
      out.title = t.value;
    } else if (key === "due_on") {
      const d = dueOn(body.due_on);
      if (!d.ok) return d;
      out.due_on = d.value;
    } else if (key === "done") {
      if (typeof body.done !== "boolean") return { ok: false, error: "done must be true or false" };
      out.done = body.done;
    } else if (key === "sort_order") {
      const s = sortOrder(body.sort_order);
      if (!s.ok) return s;
      out.sort_order = s.value;
    } else {
      return { ok: false, error: `Unknown field: ${key}` };
    }
  }
  if (!Object.keys(out).length) return { ok: false, error: "Nothing to change" };
  return { ok: true, value: out };
}

export type CascadingInput = { target_department_id: string | null; message: string };

function cascadingOne(body: unknown, prefix = ""): Parsed<CascadingInput> {
  if (!isRecord(body)) return { ok: false, error: `${prefix}must be a JSON object` };
  for (const key of Object.keys(body)) {
    if (key !== "target_department_id" && key !== "message") return { ok: false, error: `Unknown field: ${prefix}${key}` };
  }
  const target = body.target_department_id ?? null;
  if (target !== null && !isUuid(target)) return { ok: false, error: `${prefix}target_department_id must be a uuid, or null for everyone` };
  if (typeof body.message !== "string" || body.message.trim() === "") return { ok: false, error: `${prefix}message is required` };
  const message = body.message.trim();
  if (message.length > L10_CASCADING_MESSAGE_MAX) {
    return { ok: false, error: `${prefix}message must be ${L10_CASCADING_MESSAGE_MAX} characters or fewer` };
  }
  return { ok: true, value: { target_department_id: target as string | null, message } };
}

/** POST body: { target_department_id, message } or { messages: [{ target_department_id, message }] }. */
export function parseCascadingCreate(body: unknown): Parsed<CascadingInput[]> {
  if (isRecord(body) && "messages" in body) {
    for (const key of Object.keys(body)) if (key !== "messages") return { ok: false, error: `Unknown field: ${key}` };
    const list = body.messages;
    if (!Array.isArray(list) || list.length === 0) return { ok: false, error: "messages must be a non-empty list" };
    if (list.length > L10_CASCADING_BATCH_MAX) return { ok: false, error: `messages can hold at most ${L10_CASCADING_BATCH_MAX} items` };
    const out: CascadingInput[] = [];
    for (let i = 0; i < list.length; i++) {
      const one = cascadingOne(list[i], `messages[${i}].`);
      if (!one.ok) return one;
      out.push(one.value);
    }
    return { ok: true, value: out };
  }
  const one = cascadingOne(body);
  return one.ok ? { ok: true, value: [one.value] } : one;
}

function wholeNumber(raw: string | null, name: string, min: number, max: number, fallback: number): Parsed<number> {
  if (raw === null || raw === "") return { ok: true, value: fallback };
  if (!/^\d{1,6}$/.test(raw)) return { ok: false, error: `${name} must be a whole number from ${min} to ${max}` };
  const n = Number(raw);
  if (n < min || n > max) return { ok: false, error: `${name} must be a whole number from ${min} to ${max}` };
  return { ok: true, value: n };
}

export type ScorecardQuery = { weeks: number; endWeek: string | null; includeInactive: boolean };

/** ?weeks=1..26 (default 13), ?end=YYYY-MM-DD (default this week), ?all=1 (include retired measurables). */
export function parseScorecardQuery(params: URLSearchParams): Parsed<ScorecardQuery> {
  const weeks = wholeNumber(params.get("weeks"), "weeks", SCORECARD_WEEKS_MIN, SCORECARD_WEEKS_MAX, SCORECARD_WEEKS_DEFAULT);
  if (!weeks.ok) return weeks;
  const end = params.get("end");
  if (end !== null && end !== "" && !isIsoDate(end)) return { ok: false, error: "end must be a YYYY-MM-DD date" };
  return { ok: true, value: { weeks: weeks.value, endWeek: end || null, includeInactive: params.get("all") === "1" } };
}

export type HistoryQuery = { limit: number; cursor: string | null; offset: number | null };

/** ?limit=1..100 (default 20), ?cursor=<next_cursor>, or ?offset= for page numbers. */
export function parseHistoryQuery(params: URLSearchParams): Parsed<HistoryQuery> {
  const limit = wholeNumber(params.get("limit"), "limit", 1, HISTORY_LIMIT_MAX, HISTORY_LIMIT_DEFAULT);
  if (!limit.ok) return limit;
  const cursor = params.get("cursor") || null;
  const offsetRaw = params.get("offset");
  if (cursor && offsetRaw) return { ok: false, error: "Use cursor or offset, not both" };
  let offset: number | null = null;
  if (offsetRaw !== null && offsetRaw !== "") {
    const o = wholeNumber(offsetRaw, "offset", 0, 100000, 0);
    if (!o.ok) return o;
    offset = o.value;
  }
  return { ok: true, value: { limit: limit.value, cursor, offset } };
}

export type IncomingQuery = { limit: number; teamId: string | null; includeBaseWide: boolean };

/** ?limit=1..100 (default 50), ?team_id=<uuid>, ?base_wide=0 to leave out base-wide messages. */
export function parseIncomingQuery(params: URLSearchParams): Parsed<IncomingQuery> {
  const limit = wholeNumber(params.get("limit"), "limit", 1, HISTORY_LIMIT_MAX, 50);
  if (!limit.ok) return limit;
  const teamId = params.get("team_id") || null;
  if (teamId && !isUuid(teamId)) return { ok: false, error: "team_id must be a uuid" };
  return { ok: true, value: { limit: limit.value, teamId, includeBaseWide: params.get("base_wide") !== "0" } };
}
