import { resolveTeamKind, SUNDAY_FEEDBACK_TEAM_KINDS, teamCopy, type SundayFeedbackTeamKind } from "@/lib/missio/sunday-feedback/teams";

/**
 * Team key for a feedback row, so invite rows and open-link rows group together.
 *
 * TODO(hub-ui): swap to Backend's teamKeyForFeedback(row) from
 * @/lib/missio/sunday-feedback/ once it is on the base branch. This shim
 * follows the same rules: open-link rows store team_kind (one of the 9 keys
 * in teams.ts); invite rows resolve through hub_team_id and the PCO team name.
 * Unmapped PCO teams fall back to `pco:<pco_team_id>`.
 */
export type FeedbackTeamSource = {
  team_kind?: string | null;
  hub_team_id?: string | null;
  team_name?: string | null;
  pco_team_id?: string | null;
};

export type FeedbackTeam = { key: string; kind: SundayFeedbackTeamKind | null; label: string };

const KINDS = new Set<string>(SUNDAY_FEEDBACK_TEAM_KINDS);

export function isTeamKind(value: unknown): value is SundayFeedbackTeamKind {
  return typeof value === "string" && KINDS.has(value);
}

function clean(value: string | null | undefined): string | null {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed ? trimmed : null;
}

export function feedbackTeam(row: FeedbackTeamSource): FeedbackTeam {
  if (isTeamKind(row.team_kind)) {
    return { key: row.team_kind, kind: row.team_kind, label: teamCopy(row.team_kind).displayName };
  }
  const name = clean(row.team_name);
  const kind = resolveTeamKind({ hubTeamId: row.hub_team_id ?? null, pcoTeamName: name });
  if (kind) return { key: kind, kind, label: teamCopy(kind).displayName };
  const pco = clean(row.pco_team_id);
  return { key: pco ? `pco:${pco}` : `name:${(name ?? "team").toLowerCase()}`, kind: null, label: name ?? "Team" };
}
