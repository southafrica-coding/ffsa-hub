// 13-week rolling Scorecard history for one L10 team.

import { L10_COLUMNS, L10_TABLES, type L10GoalDirection, type L10MeasurableUnit } from "./types";
import type { Row } from "./validate";
import { fetchAll, loadPeople, personName, type Client, type DbResult, type Person } from "./v2-db";
import { percent, round2, scorecardStatus, scorecardTrend, toNumber, type ScorecardStatus, type ScorecardTrend } from "./v2-calc";
import { currentScorecardWeek, mondayOnOrBefore, rollingWeeks } from "./weeks";

export type ScorecardEntry = {
  week_start: string;
  value: number | null;
  goal: number | null;
  status: ScorecardStatus;
  note: string | null;
  entered_by: string | null;
};

export type ScorecardMeasurable = {
  id: string;
  title: string;
  unit: L10MeasurableUnit;
  goal_value: number | null;
  goal_direction: L10GoalDirection;
  is_active: boolean;
  owner: { id: string; name: string | null; user: Person | null } | null;
  entries: ScorecardEntry[];
  /** Values aligned with `weeks`, null where nothing was entered: ready for a sparkline. */
  sparkline: (number | null)[];
  current: ScorecardEntry;
  stats: {
    entered_count: number;
    on_track_count: number;
    off_track_count: number;
    hit_rate_percent: number | null;
    average: number | null;
    trend: ScorecardTrend;
    change: number | null;
  };
};

export async function loadScorecardHistory(
  supabase: Client,
  teamId: string,
  query: { weeks: number; endWeek: string | null; includeInactive: boolean },
  now: Date = new Date()
): Promise<DbResult<{ weeks: string[]; measurables: ScorecardMeasurable[] }>> {
  const endWeek = query.endWeek ? mondayOnOrBefore(query.endWeek) : currentScorecardWeek(now);
  const weeks = rollingWeeks(endWeek, query.weeks);

  let mq = supabase.from(L10_TABLES.measurables).select(L10_COLUMNS.measurables).eq("team_id", teamId);
  if (!query.includeInactive) mq = mq.eq("is_active", true);
  const measurables = await mq.order("sort_order", { ascending: true });
  if (measurables.error) return { data: null, error: measurables.error };
  const rows = (measurables.data ?? []) as Row[];

  const values: DbResult<Row[]> = rows.length
    ? await fetchAll(() =>
        supabase
          .from(L10_TABLES.measurable_values)
          .select(L10_COLUMNS.measurable_values)
          .eq("team_id", teamId)
          .gte("week_start", weeks[0])
          .lte("week_start", endWeek)
          .order("week_start", { ascending: true })
      )
    : { data: [], error: null };
  if (values.error) return { data: null, error: values.error };

  const byMeasurable = new Map<string, Map<string, Row>>();
  for (const v of values.data) {
    const id = String(v.measurable_id);
    if (!byMeasurable.has(id)) byMeasurable.set(id, new Map());
    byMeasurable.get(id)!.set(String(v.week_start), v);
  }
  const people = await loadPeople(supabase, rows.map((m) => m.owner_id as string | null));

  const out = rows.map((m): ScorecardMeasurable => {
    const goal = toNumber(m.goal_value);
    const direction = (m.goal_direction ?? "at_least") as L10GoalDirection;
    const stored = byMeasurable.get(String(m.id)) ?? new Map<string, Row>();
    const entries = weeks.map((week): ScorecardEntry => {
      const v = stored.get(week);
      const value = v ? toNumber(v.value) : null;
      return {
        week_start: week,
        value,
        goal,
        status: scorecardStatus(value, goal, direction),
        note: (v?.note as string | null) ?? null,
        entered_by: (v?.entered_by as string | null) ?? null,
      };
    });
    const sparkline = entries.map((e) => e.value);
    const entered = sparkline.filter((v): v is number => v !== null);
    const on = entries.filter((e) => e.status === "on_track").length;
    const off = entries.filter((e) => e.status === "off_track").length;
    const ownerId = (m.owner_id as string | null) ?? null;
    const ownerUser = ownerId ? people.get(ownerId) : undefined;
    return {
      id: String(m.id),
      title: String(m.title ?? ""),
      unit: (m.unit ?? "number") as L10MeasurableUnit,
      goal_value: goal,
      goal_direction: direction,
      is_active: m.is_active !== false,
      owner: ownerId ? { id: ownerId, name: personName(ownerUser), user: ownerUser ?? null } : null,
      entries,
      sparkline,
      current: entries[entries.length - 1],
      stats: {
        entered_count: entered.length,
        on_track_count: on,
        off_track_count: off,
        hit_rate_percent: percent(on, on + off),
        average: entered.length ? round2(entered.reduce((s, v) => s + v, 0) / entered.length) : null,
        ...scorecardTrend(sparkline),
      },
    };
  });
  return { data: { weeks, measurables: out }, error: null };
}
