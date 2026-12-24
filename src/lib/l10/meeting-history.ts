// Meeting History & stats for one L10 team: past concluded meetings with
// average rating, To-Do completion, issues solved and cascading messages.

import { L10_TABLES } from "./types";
import type { Row } from "./validate";
import { fetchAll, fetchIn, isMissingTable, type Client, type DbErr, type DbResult } from "./v2-db";
import { decodeCursor, encodeCursor, meanRating, percent, type HistoryCursor } from "./v2-calc";
import { L10_V2_TABLES } from "./v2-types";
import { sastDate } from "./weeks";

type MeetingRow = {
  id: string;
  team_id: string;
  department_id: string | null;
  started_at: string;
  ended_at: string;
  facilitator_id: string | null;
  notes: string | null;
};

export type MeetingHistoryItem = {
  id: string;
  team_id: string;
  started_at: string;
  ended_at: string;
  duration_minutes: number | null;
  facilitator_id: string | null;
  notes: string | null;
  attendee_count: number;
  rating_count: number;
  average_rating: number | null;
  todos: { total: number; completed: number; completion_percent: number | null };
  issues_solved_count: number;
  issues_raised_count: number;
  cascading_message_count: number | null;
};

export type HistorySummary = {
  meetings_counted: number;
  average_rating: number | null;
  rating_count: number;
  todo_completion_percent: number | null;
  todos_total: number;
  todos_completed: number;
  issues_solved: number;
  cascading_messages: number | null;
};

export type HistoryPage = {
  meetings: MeetingHistoryItem[];
  summary: HistorySummary;
  pagination: { limit: number; next_cursor: string | null; has_more: boolean; offset: number | null; total: number };
  cascading_available: boolean;
};

const MEETING_COLS = "id, team_id, department_id, started_at, ended_at, facilitator_id, notes";

/** Newest ended first, then id descending for a stable order. */
function byEndedDesc(a: MeetingRow, b: MeetingRow) {
  const ta = Date.parse(a.ended_at);
  const tb = Date.parse(b.ended_at);
  if (ta !== tb) return tb - ta;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

function afterCursor(m: MeetingRow, c: HistoryCursor) {
  const t = Date.parse(m.ended_at);
  const ct = Date.parse(c.endedAt);
  return t < ct || (t === ct && m.id < c.id);
}

function durationMinutes(start: string, end: string): number | null {
  const ms = Date.parse(end) - Date.parse(start);
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 60000) : null;
}

/**
 * To-dos that belong to a meeting: those created in it (source_meeting_id),
 * plus those due between the day it started and the day it ended (SAST) that
 * no meeting created. A to-do created in a meeting counts only for that meeting.
 */
export function todosForMeeting(
  meeting: { id: string; started_at: string; ended_at: string },
  todos: readonly Row[]
): Row[] {
  const from = sastDate(meeting.started_at);
  const to = sastDate(meeting.ended_at);
  return todos.filter((t) => {
    if (t.source_meeting_id) return t.source_meeting_id === meeting.id;
    const due = t.due_on as string | null;
    return !!due && due >= from && due <= to;
  });
}

function group(rows: Row[], key: string) {
  const map = new Map<string, Row[]>();
  for (const r of rows) {
    const k = r[key];
    if (typeof k !== "string") continue;
    const list = map.get(k);
    if (list) list.push(r);
    else map.set(k, [r]);
  }
  return map;
}

async function statsFor(
  supabase: Client,
  teamId: string,
  meetings: MeetingRow[]
): Promise<DbResult<{ items: Map<string, MeetingHistoryItem>; cascadingAvailable: boolean }>> {
  const items = new Map<string, MeetingHistoryItem>();
  if (!meetings.length) return { data: { items, cascadingAvailable: true }, error: null };
  const ids = meetings.map((m) => m.id);
  const [attendees, todos, solved, raised, cascading] = await Promise.all([
    fetchIn(supabase, L10_TABLES.attendees, "meeting_id, profile_id, rating", "meeting_id", ids, (q) => q.eq("team_id", teamId)),
    fetchAll(() =>
      supabase.from(L10_TABLES.todos).select("id, done, due_on, source_meeting_id, created_at").eq("team_id", teamId).order("id", { ascending: true })
    ),
    fetchIn(supabase, L10_TABLES.issues, "id, resolved_meeting_id", "resolved_meeting_id", ids, (q) => q.eq("team_id", teamId)),
    fetchIn(supabase, L10_TABLES.issues, "id, source_meeting_id", "source_meeting_id", ids, (q) => q.eq("team_id", teamId)),
    fetchIn(supabase, L10_V2_TABLES.cascading_messages, "id, meeting_id", "meeting_id", ids, (q) => q.eq("from_team_id", teamId)),
  ]);
  for (const r of [attendees, todos, solved, raised]) if (r.error) return { data: null, error: r.error };
  let cascadingAvailable = true;
  if (cascading.error) {
    if (!isMissingTable(cascading.error)) return { data: null, error: cascading.error };
    cascadingAvailable = false;
  }
  const att = group(attendees.data ?? [], "meeting_id");
  const sol = group(solved.data ?? [], "resolved_meeting_id");
  const rai = group(raised.data ?? [], "source_meeting_id");
  const cas = group(cascading.error ? [] : cascading.data ?? [], "meeting_id");
  for (const m of meetings) {
    const a = att.get(m.id) ?? [];
    const rating = meanRating(a.map((x) => x.rating));
    const td = todosForMeeting(m, todos.data ?? []);
    const completed = td.filter((t) => t.done === true).length;
    items.set(m.id, {
      id: m.id,
      team_id: m.team_id,
      started_at: m.started_at,
      ended_at: m.ended_at,
      duration_minutes: durationMinutes(m.started_at, m.ended_at),
      facilitator_id: m.facilitator_id,
      notes: m.notes,
      attendee_count: a.length,
      rating_count: rating.count,
      average_rating: rating.average,
      todos: { total: td.length, completed, completion_percent: percent(completed, td.length) },
      issues_solved_count: (sol.get(m.id) ?? []).length,
      issues_raised_count: (rai.get(m.id) ?? []).length,
      cascading_message_count: cascadingAvailable ? (cas.get(m.id) ?? []).length : null,
    });
  }
  return { data: { items, cascadingAvailable }, error: null };
}

function summarize(items: MeetingHistoryItem[], cascadingAvailable: boolean): HistorySummary {
  const rated = items.filter((i) => i.average_rating !== null);
  // Rolling average rating: the mean of per-meeting average ratings, so a
  // meeting with more raters does not weigh more.
  const avg = rated.length ? Math.round((rated.reduce((s, i) => s + (i.average_rating ?? 0), 0) / rated.length) * 10) / 10 : null;
  const total = items.reduce((s, i) => s + i.todos.total, 0);
  const completed = items.reduce((s, i) => s + i.todos.completed, 0);
  return {
    meetings_counted: items.length,
    average_rating: avg,
    rating_count: items.reduce((s, i) => s + i.rating_count, 0),
    todo_completion_percent: percent(completed, total),
    todos_total: total,
    todos_completed: completed,
    issues_solved: items.reduce((s, i) => s + i.issues_solved_count, 0),
    cascading_messages: cascadingAvailable ? items.reduce((s, i) => s + (i.cascading_message_count ?? 0), 0) : null,
  };
}

export type HistoryRequest = { limit: number; cursor: string | null; offset: number | null };

export async function loadMeetingHistory(
  supabase: Client,
  teamId: string,
  req: HistoryRequest
): Promise<{ ok: true; value: HistoryPage } | { ok: false; badCursor: true } | { ok: false; error: DbErr }> {
  let cursor: HistoryCursor | null = null;
  if (req.cursor) {
    cursor = decodeCursor(req.cursor);
    if (!cursor) return { ok: false, badCursor: true };
  }
  const all = await fetchAll(() =>
    supabase.from(L10_TABLES.meetings).select(MEETING_COLS).eq("team_id", teamId).not("ended_at", "is", null).order("ended_at", { ascending: false })
  );
  if (all.error) return { ok: false, error: all.error };
  const concluded = (all.data as MeetingRow[]).sort(byEndedDesc);

  const stats = await statsFor(supabase, teamId, concluded);
  if (stats.error) return { ok: false, error: stats.error };
  const { items, cascadingAvailable } = stats.data;

  let start = 0;
  if (cursor) {
    const i = concluded.findIndex((m) => afterCursor(m, cursor!));
    start = i < 0 ? concluded.length : i;
  }
  if (req.offset !== null) start = req.offset;
  const slice = concluded.slice(start, start + req.limit);
  const hasMore = start + slice.length < concluded.length;
  const last = slice[slice.length - 1];
  const view = (m: MeetingRow) => items.get(m.id)!;
  return {
    ok: true,
    value: {
      meetings: slice.map(view),
      summary: summarize(concluded.map(view), cascadingAvailable),
      pagination: {
        limit: req.limit,
        next_cursor: hasMore && last ? encodeCursor({ endedAt: last.ended_at, id: last.id }) : null,
        has_more: hasMore,
        offset: req.offset,
        total: concluded.length,
      },
      cascading_available: cascadingAvailable,
    },
  };
}
