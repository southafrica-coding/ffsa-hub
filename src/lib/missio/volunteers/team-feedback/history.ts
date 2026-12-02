import "server-only";
import { formatServiceDate } from "@/lib/missio/sunday-feedback/dates";
import { asRating } from "@/lib/missio/sunday-feedback/format";
import { feedbackTeam } from "./team-key";
import type { HistorySunday, HistoryTeam, TeamFeedbackEntry, TeamFeedbackHistory } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

/**
 * Past feedback for the Volunteers → Team feedback tab. Read-only, through
 * the SIGNED-IN USER's client so 472 RLS (pastors and org admins SELECT)
 * stays the gate on top of the page's pastor check. No service-role client.
 *
 * Backend's per-Sunday GET covers this week's cards and remind state. It
 * does not list earlier Sundays, so this loader reads them directly.
 */
const BASE_COLUMNS =
  "id, invite_id, service_date, hub_team_id, position, rating, went_well, improve, issues, celebrate_followup, team_answers, submitted_at";
/** 475 open-link columns. Not applied everywhere yet, so we fall back without them. */
const OPEN_LINK_COLUMNS = `${BASE_COLUMNS}, source, team_kind, submitter_name`;
const INVITE_COLUMNS = "id, hub_team_id, team_name, pco_team_id";

/** Row cap: 12 Sundays × 9 teams × a few leads each, with room to spare. */
const ROW_LIMIT = 500;
export const HISTORY_SUNDAYS = 12;

type FeedbackHistoryRow = {
  id: string;
  invite_id: string | null;
  service_date: string;
  hub_team_id: string | null;
  position: string | null;
  rating: number | null;
  went_well: string | null;
  improve: string | null;
  issues: string | null;
  celebrate_followup: string | null;
  team_answers: unknown;
  submitted_at: string | null;
  source?: string | null;
  team_kind?: string | null;
  submitter_name?: string | null;
};

type InviteTeamRow = { id: string; hub_team_id: string | null; team_name: string | null; pco_team_id: string | null };

function missingColumn(error: { code?: string } | null | undefined): boolean {
  return error?.code === "42703" || error?.code === "PGRST204";
}

function toEntry(row: FeedbackHistoryRow): TeamFeedbackEntry {
  const answers = row.team_answers && typeof row.team_answers === "object" && !Array.isArray(row.team_answers);
  return {
    position: row.position ?? null,
    submitterName: row.submitter_name ?? null,
    rating: asRating(row.rating),
    wentWell: row.went_well ?? null,
    improve: row.improve ?? null,
    issues: row.issues ?? null,
    celebrateFollowup: row.celebrate_followup ?? null,
    teamAnswers: answers ? (row.team_answers as Record<string, unknown>) : {},
    submittedAt: row.submitted_at ?? null,
  };
}

async function readFeedback(db: Client, orgId: string, before: string) {
  const query = (columns: string) =>
    db
      .from("missio_sunday_feedback")
      .select(columns)
      .eq("org_id", orgId)
      .lt("service_date", before)
      .order("service_date", { ascending: false })
      .order("submitted_at", { ascending: true })
      .limit(ROW_LIMIT);
  const first = await query(OPEN_LINK_COLUMNS);
  if (!first.error) return first;
  if (!missingColumn(first.error)) return first;
  return query(BASE_COLUMNS);
}

export async function loadTeamFeedbackHistory(
  orgId: string,
  options: { db: Client; before: string; sundays?: number },
): Promise<TeamFeedbackHistory> {
  const db = options?.db;
  if (!db) {
    console.error("[missio-volunteers] team feedback history needs the user client");
    return { status: "error" };
  }

  const { data, error } = await readFeedback(db, orgId, options.before);
  if (error) {
    console.error("[missio-volunteers] team feedback history failed", error.code ?? "query");
    return { status: "error" };
  }
  const rows = (data ?? []) as FeedbackHistoryRow[];

  const inviteIds = [...new Set(rows.map((row) => row.invite_id).filter((id): id is string => Boolean(id)))];
  const invites = new Map<string, InviteTeamRow>();
  if (inviteIds.length > 0) {
    const result = await db
      .from("missio_sunday_feedback_invites")
      .select(INVITE_COLUMNS)
      .eq("org_id", orgId)
      .in("id", inviteIds);
    if (result.error) {
      console.error("[missio-volunteers] team feedback invites failed", result.error.code ?? "query");
      return { status: "error" };
    }
    for (const invite of (result.data ?? []) as InviteTeamRow[]) invites.set(invite.id, invite);
  }

  const limit = options.sundays ?? HISTORY_SUNDAYS;
  const byDate = new Map<string, Map<string, HistoryTeam>>();
  for (const row of rows) {
    if (!byDate.has(row.service_date)) {
      if (byDate.size >= limit) continue;
      byDate.set(row.service_date, new Map());
    }
    const invite = row.invite_id ? invites.get(row.invite_id) : undefined;
    const team = feedbackTeam({
      team_kind: row.team_kind ?? null,
      hub_team_id: invite?.hub_team_id ?? row.hub_team_id ?? null,
      team_name: invite?.team_name ?? null,
      pco_team_id: invite?.pco_team_id ?? null,
    });
    const teams = byDate.get(row.service_date)!;
    const group = teams.get(team.key) ?? { teamKey: team.key, displayName: team.label, entries: [] };
    group.entries.push(toEntry(row));
    teams.set(team.key, group);
  }

  const sundays: HistorySunday[] = [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([serviceDate, teams]) => ({
      serviceDate,
      serviceDateLabel: formatServiceDate(serviceDate),
      teams: [...teams.values()].sort((a, b) => a.displayName.localeCompare(b.displayName)),
    }));
  return { status: "ok", sundays };
}
