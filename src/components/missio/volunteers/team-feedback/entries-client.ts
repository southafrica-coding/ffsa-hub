import { isFeedbackTeamKey, teamKeyForFeedback } from "@/lib/missio/sunday-feedback/team-key";
import type {
  FeedbackRange,
  FeedbackSunday,
  FeedbackTeam,
  PendingInvite,
  TeamFeedbackEntry,
} from "@/lib/missio/volunteers/team-feedback/types";

/**
 * Client for Backend's read path (CONTRACT.md, #834):
 *   GET /api/missio/sundays/feedback-entries            this week's Sunday (most recent Sunday before today, SAST)
 *   GET …?sunday=YYYY-MM-DD                             one Sunday
 *   GET …?from=YYYY-MM-DD&to=YYYY-MM-DD                 a range, at most 91 days
 * Every Sunday comes back with all 9 teams in canonical order (then unmapped PCO teams).
 * A switched-off route is a plain 404 with no body: "not available yet".
 */
export const FEEDBACK_ENTRIES_PATH = "/api/missio/sundays/feedback-entries";

/** History is paged in windows of this many days (the route allows 91, inclusive). */
export const HISTORY_WINDOW_DAYS = 91;

export type EntriesErrorCode = "unauthenticated" | "forbidden" | "not_deployed" | "server_error" | "network";
export type EntriesResult =
  | { ok: true; range: FeedbackRange | null; sundays: FeedbackSunday[] }
  | { ok: false; code: EntriesErrorCode };
export type EntriesQuery = { sunday: string } | { from: string; to: string } | Record<string, never>;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
type Rec = Record<string, unknown>;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function record(value: unknown): Rec | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Rec) : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function iso(value: unknown): string | null {
  const raw = text(value);
  return raw && !Number.isNaN(new Date(raw).getTime()) ? raw : null;
}

function rating(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5 ? value : null;
}

function list<T>(value: unknown, parse: (item: unknown) => T | null): T[] {
  return Array.isArray(value) ? value.map(parse).filter((item): item is T => item !== null) : [];
}

export function parseEntry(value: unknown): TeamFeedbackEntry | null {
  const r = record(value);
  if (!r) return null;
  return {
    id: text(r.id),
    source: r.source === "invite" || r.source === "open_link" ? r.source : null,
    submitterName: text(r.submitterName),
    position: text(r.position),
    rating: rating(r.overall),
    details: text(r.details),
    wentWell: text(r.wentWell),
    improve: text(r.improve),
    issues: text(r.issues),
    celebrateFollowup: text(r.celebrateFollowup),
    submittedAt: iso(r.submittedAt),
  };
}

function parsePending(value: unknown): PendingInvite | null {
  const r = record(value);
  if (!r) return null;
  const status = r.status === "pending" || r.status === "sent" || r.status === "reminded" ? r.status : null;
  if (!status) return null;
  return { status, position: text(r.position), name: text(r.name) };
}

export function parseTeam(value: unknown): FeedbackTeam | null {
  const r = record(value);
  if (!r) return null;
  const displayName = text(r.displayName);
  // teamKey is one of the 9 or null. If a response ever leaves it out, derive it the
  // same way Backend does, from the team name.
  const teamKey =
    r.teamKey === undefined
      ? teamKeyForFeedback({ teamName: displayName })
      : isFeedbackTeamKey(r.teamKey)
        ? r.teamKey
        : null;
  const key = text(r.key) ?? teamKey;
  if (!key) return null;
  const entries = list(r.entries, parseEntry);
  return {
    key,
    teamKey,
    displayName: displayName ?? key,
    answered: r.answered === true || entries.length > 0,
    entries,
    pending: list(r.pending, parsePending),
    lastRemindedAt: iso(r.lastRemindedAt),
    nextAllowedAt: iso(r.nextAllowedAt),
  };
}

export function parseSunday(value: unknown): FeedbackSunday | null {
  const r = record(value);
  const serviceDate = r ? text(r.serviceDate) : null;
  if (!r || !serviceDate || !ISO_DATE.test(serviceDate)) return null;
  return {
    serviceDate,
    serviceDateLabel: text(r.serviceDateLabel) ?? serviceDate,
    teams: list(r.teams, parseTeam),
  };
}

export function parseEntries(body: unknown): EntriesResult | null {
  const r = record(body);
  if (!r || !Array.isArray(r.sundays)) return null;
  const range = record(r.range);
  const from = range ? text(range.from) : null;
  const to = range ? text(range.to) : null;
  return {
    ok: true,
    range: from && to ? { from, to } : null,
    sundays: list(r.sundays, parseSunday).sort((a, b) => b.serviceDate.localeCompare(a.serviceDate)),
  };
}

/** Maps by status and `code` only. Server text (`error`) is never passed on. */
export function entriesFailure(status: number, body: unknown): EntriesErrorCode {
  const code = record(body)?.code;
  if (status === 401) return "unauthenticated";
  if (status === 403 || code === "forbidden" || code === "no_org") return "forbidden";
  if (status === 404 || status === 405) return "not_deployed";
  return "server_error";
}

export function entriesUrl(query: EntriesQuery = {}): string {
  const params = new URLSearchParams();
  if ("sunday" in query) params.set("sunday", query.sunday);
  if ("from" in query) {
    params.set("from", query.from);
    params.set("to", query.to);
  }
  const qs = params.toString();
  return qs ? `${FEEDBACK_ENTRIES_PATH}?${qs}` : FEEDBACK_ENTRIES_PATH;
}

export async function fetchEntries(
  query: EntriesQuery = {},
  fetchImpl: FetchLike = (url, init) => fetch(url, init),
  signal?: AbortSignal,
): Promise<EntriesResult> {
  let response: Response;
  try {
    response = await fetchImpl(entriesUrl(query), signal ? { cache: "no-store", signal } : { cache: "no-store" });
  } catch {
    return { ok: false, code: "network" };
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) return { ok: false, code: entriesFailure(response.status, body) };
  return parseEntries(body) ?? { ok: false, code: "server_error" };
}

/** YYYY-MM-DD plus days, in UTC calendar terms (dates only, no time zone). */
export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Past feedback stops paging after this many empty 91-day windows in a row. */
export const HISTORY_EMPTY_WINDOWS_TO_STOP = 2;

/** The 91-day (inclusive) history window ending the day before `before` (exclusive bound). */
export function historyWindow(before: string): { from: string; to: string } {
  const to = addDays(before, -1);
  return { from: addDays(to, -(HISTORY_WINDOW_DAYS - 1)), to };
}

/** Earlier Sundays that have at least one note, with only the teams that answered. */
export function answeredOnly(sundays: FeedbackSunday[]): FeedbackSunday[] {
  return sundays
    .map((sunday) => ({ ...sunday, teams: sunday.teams.filter((team) => team.entries.length > 0) }))
    .filter((sunday) => sunday.teams.length > 0);
}
