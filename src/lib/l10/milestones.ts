// Rock milestones (535: l10_rock_milestones) for one L10 team's rocks.
// Reads and writes use the caller's session client, so 535's RLS applies
// (l10_can_read_rock / l10_can_write_rock: team access for a team rock).

import { L10_TABLES } from "./types";
import type { Row } from "./validate";
import { fetchIn, type Client, type DbResult } from "./v2-db";
import { milestoneProgress, type MilestoneProgress } from "./v2-calc";
import { L10_V2_COLUMNS, L10_V2_TABLES, type L10RockMilestone } from "./v2-types";

export type TeamRock = {
  id: string;
  team_id: string;
  quarter: string;
  title: string;
  owner_user_id: string | null;
  status: string;
  due_on: string | null;
};

export type RockWithMilestones = {
  rock: TeamRock;
  milestones: L10RockMilestone[];
  progress: MilestoneProgress;
};

const ROCK_SUMMARY_COLUMNS = "id, team_id, quarter, title, owner_user_id, status, due_on";

/** 535's index order: sort_order, due_on; then created_at for a stable order. */
function sortMilestones(rows: L10RockMilestone[]): L10RockMilestone[] {
  return [...rows].sort((a, b) => {
    const as = a.sort_order ?? 0;
    const bs = b.sort_order ?? 0;
    if (as !== bs) return as - bs;
    const ad = a.due_on ?? "9999-12-31";
    const bd = b.due_on ?? "9999-12-31";
    if (ad !== bd) return ad < bd ? -1 : 1;
    return String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""));
  });
}

/** A rock of this team (team rocks only; a department rock has team_id null). */
export async function loadTeamRock(supabase: Client, teamId: string, rockId: string): Promise<DbResult<TeamRock | null>> {
  const res = await supabase
    .from(L10_TABLES.rocks)
    .select(ROCK_SUMMARY_COLUMNS)
    .eq("id", rockId)
    .eq("team_id", teamId)
    .maybeSingle();
  if (res.error) return { data: null, error: res.error };
  return { data: (res.data as TeamRock | null) ?? null, error: null };
}

export async function listMilestones(supabase: Client, rockId: string): Promise<DbResult<L10RockMilestone[]>> {
  const res = await supabase.from(L10_V2_TABLES.rock_milestones).select(L10_V2_COLUMNS.rock_milestones).eq("rock_id", rockId);
  if (res.error) return { data: null, error: res.error };
  return { data: sortMilestones((res.data ?? []) as L10RockMilestone[]), error: null };
}

/** The team's rocks (optionally one quarter), each with its milestones and completion. */
export async function listTeamRockMilestones(
  supabase: Client,
  teamId: string,
  quarter: string | null
): Promise<DbResult<RockWithMilestones[]>> {
  let q = supabase.from(L10_TABLES.rocks).select(ROCK_SUMMARY_COLUMNS).eq("team_id", teamId);
  if (quarter) q = q.eq("quarter", quarter);
  const rocks = await q.order("created_at", { ascending: true });
  if (rocks.error) return { data: null, error: rocks.error };
  const rockRows = (rocks.data ?? []) as TeamRock[];
  const ms: DbResult<Row[]> = rockRows.length
    ? await fetchIn(supabase, L10_V2_TABLES.rock_milestones, L10_V2_COLUMNS.rock_milestones, "rock_id", rockRows.map((r) => r.id))
    : { data: [], error: null };
  if (ms.error) return { data: null, error: ms.error };
  const byRock = new Map<string, L10RockMilestone[]>();
  for (const m of ms.data as L10RockMilestone[]) {
    const list = byRock.get(m.rock_id) ?? [];
    list.push(m);
    byRock.set(m.rock_id, list);
  }
  return {
    data: rockRows.map((rock) => {
      const milestones = sortMilestones(byRock.get(rock.id) ?? []);
      return { rock, milestones, progress: milestoneProgress(milestones) };
    }),
    error: null,
  };
}

/** done_at is set when done becomes true and cleared when it becomes false. */
function stamps(values: Row, now: Date): Row {
  if (!("done" in values)) return { ...values };
  return { ...values, done_at: values.done ? now.toISOString() : null };
}

export async function createMilestone(
  supabase: Client,
  rockId: string,
  values: Row,
  userId: string,
  now: Date = new Date()
): Promise<DbResult<L10RockMilestone>> {
  const row = { ...stamps({ done: false, ...values }, now), rock_id: rockId, created_by: userId };
  const res = await supabase.from(L10_V2_TABLES.rock_milestones).insert(row).select(L10_V2_COLUMNS.rock_milestones).single();
  if (res.error) return { data: null, error: res.error };
  return { data: res.data as L10RockMilestone, error: null };
}

export async function updateMilestone(
  supabase: Client,
  rockId: string,
  milestoneId: string,
  values: Row,
  now: Date = new Date()
): Promise<DbResult<L10RockMilestone | null>> {
  const res = await supabase
    .from(L10_V2_TABLES.rock_milestones)
    .update(stamps(values, now))
    .eq("id", milestoneId)
    .eq("rock_id", rockId)
    .select(L10_V2_COLUMNS.rock_milestones);
  if (res.error) return { data: null, error: res.error };
  return { data: ((res.data ?? []) as L10RockMilestone[])[0] ?? null, error: null };
}

export async function deleteMilestone(supabase: Client, rockId: string, milestoneId: string): Promise<DbResult<boolean>> {
  const res = await supabase.from(L10_V2_TABLES.rock_milestones).delete().eq("id", milestoneId).eq("rock_id", rockId).select("id");
  if (res.error) return { data: null, error: res.error };
  return { data: ((res.data ?? []) as Row[]).length > 0, error: null };
}
