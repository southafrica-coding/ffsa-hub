import type { TeamFeedbackEntry, WeekTeam } from "@/lib/missio/volunteers/team-feedback/types";

/**
 * Client for Backend's per-Sunday team feedback GET. Per team it returns
 * { teamKey, displayName, answered, entries[], lastRemindedAt, nextAllowedAt }.
 *
 * TODO(hub-ui): confirm this path against Backend's CONTRACT.md on their PR.
 * It is the only place the path lives.
 */
export const TEAM_FEEDBACK_WEEK_PATH = "/api/missio/sunday-feedback/teams";

export type WeekErrorCode = "unauthenticated" | "forbidden" | "not_enabled" | "not_deployed" | "server_error" | "network";
export type WeekResult = { ok: true; teams: WeekTeam[] } | { ok: false; code: WeekErrorCode };

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function iso(value: unknown): string | null {
  const raw = text(value);
  return raw && !Number.isNaN(new Date(raw).getTime()) ? raw : null;
}

function rating(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
}

/** Accepts camelCase (the contract) and snake_case keys, so a small naming drift doesn't blank the cards. */
function pick(record: Record<string, unknown>, camel: string, snake: string): unknown {
  return record[camel] ?? record[snake];
}

export function parseEntry(value: unknown): TeamFeedbackEntry | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const answers = pick(record, "teamAnswers", "team_answers");
  return {
    position: text(record.position),
    submitterName: text(pick(record, "submitterName", "submitter_name")),
    rating: rating(record.rating),
    wentWell: text(pick(record, "wentWell", "went_well")),
    improve: text(record.improve),
    issues: text(record.issues),
    celebrateFollowup: text(pick(record, "celebrateFollowup", "celebrate_followup")),
    teamAnswers: answers && typeof answers === "object" && !Array.isArray(answers) ? (answers as Record<string, unknown>) : {},
    submittedAt: iso(pick(record, "submittedAt", "submitted_at")),
  };
}

export function parseWeekTeam(value: unknown): WeekTeam | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const teamKey = text(record.teamKey);
  if (!teamKey) return null;
  const entries = Array.isArray(record.entries)
    ? record.entries.map(parseEntry).filter((entry): entry is TeamFeedbackEntry => entry !== null)
    : [];
  return {
    teamKey,
    displayName: text(record.displayName) ?? teamKey,
    answered: record.answered === true || entries.length > 0,
    entries,
    lastRemindedAt: iso(record.lastRemindedAt),
    nextAllowedAt: iso(record.nextAllowedAt),
  };
}

export function parseWeek(body: unknown): WeekTeam[] | null {
  const list = Array.isArray(body)
    ? body
    : body && typeof body === "object" && Array.isArray((body as { teams?: unknown }).teams)
      ? (body as { teams: unknown[] }).teams
      : null;
  if (!list) return null;
  return list.map(parseWeekTeam).filter((team): team is WeekTeam => team !== null);
}

function failure(status: number, body: unknown): WeekErrorCode {
  const raw = body && typeof body === "object" ? (body as { error?: unknown }).error : null;
  if (raw === "unauthenticated" || status === 401) return "unauthenticated";
  if (raw === "forbidden" || status === 403) return "forbidden";
  if (raw === "not_enabled") return "not_enabled";
  if (status === 404 || status === 405) return "not_deployed";
  return "server_error";
}

export async function fetchWeek(
  serviceDate: string,
  fetchImpl: FetchLike = (url, init) => fetch(url, init),
): Promise<WeekResult> {
  let response: Response;
  try {
    response = await fetchImpl(`${TEAM_FEEDBACK_WEEK_PATH}?serviceDate=${encodeURIComponent(serviceDate)}`, {
      cache: "no-store",
    });
  } catch {
    return { ok: false, code: "network" };
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) return { ok: false, code: failure(response.status, body) };
  const teams = parseWeek(body);
  return teams ? { ok: true, teams } : { ok: false, code: "server_error" };
}
