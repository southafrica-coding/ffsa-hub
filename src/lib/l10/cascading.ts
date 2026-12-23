// Cascading Messages (535: l10_cascading_messages): what an L10 meeting wants
// another department (or, with target_department_id null, everyone) to hear,
// recorded during the meeting or at Conclude, and read by the target department.

import { L10_TABLES } from "./types";
import { fetchIn, type Client, type DbResult } from "./v2-db";
import { L10_V2_COLUMNS, L10_V2_TABLES, type L10CascadingMessage } from "./v2-types";
import type { CascadingInput } from "./v2-validate";

export type MeetingRef = { id: string; team_id: string; started_at: string; ended_at: string | null };

export type CascadingMessageView = L10CascadingMessage & {
  base_wide: boolean;
  target_department: { id: string; slug: string; name: string } | null;
  from_team: { id: string; slug: string; name: string; department_id: string } | null;
  meeting: { id: string; started_at: string; ended_at: string | null } | null;
};

export async function loadTeamMeeting(supabase: Client, teamId: string, meetingId: string): Promise<DbResult<MeetingRef | null>> {
  const res = await supabase
    .from(L10_TABLES.meetings)
    .select("id, team_id, started_at, ended_at")
    .eq("id", meetingId)
    .eq("team_id", teamId)
    .maybeSingle();
  if (res.error) return { data: null, error: res.error };
  return { data: (res.data as MeetingRef | null) ?? null, error: null };
}

type Dept = { id: string; slug: string; name: string };
type Team = { id: string; slug: string; name: string; department_id: string };

/** Adds the target department, sending team and meeting to each message. */
export async function decorateMessages(supabase: Client, rows: L10CascadingMessage[]): Promise<DbResult<CascadingMessageView[]>> {
  if (!rows.length) return { data: [], error: null };
  const [depts, teams, meetings] = await Promise.all([
    fetchIn(supabase, "staff_ministries", "id, slug, name", "id", rows.map((r) => r.target_department_id).filter((d): d is string => !!d)),
    fetchIn(supabase, L10_TABLES.teams, "id, slug, name, department_id", "id", rows.map((r) => r.from_team_id)),
    fetchIn(supabase, L10_TABLES.meetings, "id, started_at, ended_at", "id", rows.map((r) => r.meeting_id)),
  ]);
  for (const r of [depts, teams, meetings]) if (r.error) return { data: null, error: r.error };
  const deptOf = new Map((depts.data as Dept[]).map((d) => [d.id, d]));
  const teamOf = new Map((teams.data as Team[]).map((t) => [t.id, t]));
  const meetingOf = new Map((meetings.data as MeetingRef[]).map((m) => [m.id, m]));
  return {
    data: rows.map((r) => {
      const m = meetingOf.get(r.meeting_id);
      return {
        ...r,
        base_wide: r.target_department_id === null,
        target_department: r.target_department_id ? deptOf.get(r.target_department_id) ?? null : null,
        from_team: teamOf.get(r.from_team_id) ?? null,
        meeting: m ? { id: m.id, started_at: m.started_at, ended_at: m.ended_at } : null,
      };
    }),
    error: null,
  };
}

export async function listMeetingMessages(supabase: Client, meetingId: string, teamId: string): Promise<DbResult<CascadingMessageView[]>> {
  const res = await supabase
    .from(L10_V2_TABLES.cascading_messages)
    .select(L10_V2_COLUMNS.cascading_messages)
    .eq("meeting_id", meetingId)
    .eq("from_team_id", teamId)
    .order("created_at", { ascending: true });
  if (res.error) return { data: null, error: res.error };
  return decorateMessages(supabase, (res.data ?? []) as L10CascadingMessage[]);
}

/** Which of the target departments exist. */
export async function existingDepartmentIds(supabase: Client, ids: readonly string[]): Promise<DbResult<Set<string>>> {
  const res = await fetchIn(supabase, "staff_ministries", "id", "id", ids);
  if (res.error) return { data: null, error: res.error };
  return { data: new Set((res.data as { id: string }[]).map((d) => d.id)), error: null };
}

export async function createMessages(
  supabase: Client,
  meetingId: string,
  teamId: string,
  userId: string,
  inputs: readonly CascadingInput[]
): Promise<DbResult<L10CascadingMessage[]>> {
  const res = await supabase
    .from(L10_V2_TABLES.cascading_messages)
    .insert(inputs.map((i) => ({ ...i, meeting_id: meetingId, from_team_id: teamId, created_by: userId })))
    .select(L10_V2_COLUMNS.cascading_messages);
  if (res.error) return { data: null, error: res.error };
  return { data: (res.data ?? []) as L10CascadingMessage[], error: null };
}

export async function deleteMessage(supabase: Client, meetingId: string, teamId: string, messageId: string): Promise<DbResult<boolean>> {
  const res = await supabase
    .from(L10_V2_TABLES.cascading_messages)
    .delete()
    .eq("id", messageId)
    .eq("meeting_id", meetingId)
    .eq("from_team_id", teamId)
    .select("id");
  if (res.error) return { data: null, error: res.error };
  return { data: ((res.data ?? []) as { id: string }[]).length > 0, error: null };
}

/**
 * Messages sent to a department, newest first, plus base-wide ones (535:
 * target_department_id null) unless includeBaseWide is false. RLS decides
 * which the caller may read.
 */
export async function listIncomingMessages(
  supabase: Client,
  departmentId: string,
  query: { limit: number; teamId: string | null; includeBaseWide: boolean }
): Promise<DbResult<CascadingMessageView[]>> {
  const read = async (baseWide: boolean) => {
    let q = supabase.from(L10_V2_TABLES.cascading_messages).select(L10_V2_COLUMNS.cascading_messages);
    q = baseWide ? q.is("target_department_id", null) : q.eq("target_department_id", departmentId);
    if (query.teamId) q = q.eq("from_team_id", query.teamId);
    return q.order("created_at", { ascending: false }).limit(query.limit);
  };
  const [targeted, baseWide] = await Promise.all([read(false), query.includeBaseWide ? read(true) : Promise.resolve({ data: [], error: null })]);
  if (targeted.error) return { data: null, error: targeted.error };
  if (baseWide.error) return { data: null, error: baseWide.error };
  const merged = [...((targeted.data ?? []) as L10CascadingMessage[]), ...((baseWide.data ?? []) as L10CascadingMessage[])]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, query.limit);
  return decorateMessages(supabase, merged);
}
