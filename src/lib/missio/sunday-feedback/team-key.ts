import { SUNDAY_FEEDBACK_TEAM_KINDS, resolveTeamKind, type SundayFeedbackTeamKind } from "./teams";

/**
 * The 9-team key for a feedback row, token (invite) rows and open-link rows
 * alike, with no backfill. Client-safe: imports nothing server-side.
 *
 *   open-link row  → its team_kind (migration 475), when it is one of the 9
 *   invite row     → resolveTeamKind on the invite's hub_team_id (the serve-form
 *                    slug from the PCO team map, 460) then its PCO team_name
 *   anything else  → null (a PCO-only team we can't map)
 *
 * Accepts the database column names (snake_case) or the camelCase the API and
 * components use. Pass the invite's fields for a token row (a feedback row has
 * its hub_team_id too; team_name lives on the invite).
 */
export type FeedbackTeamSource = {
  team_kind?: string | null;
  teamKind?: string | null;
  hub_team_id?: string | null;
  hubTeamId?: string | null;
  team_name?: string | null;
  teamName?: string | null;
};

export function isFeedbackTeamKey(value: unknown): value is SundayFeedbackTeamKind {
  return typeof value === "string" && (SUNDAY_FEEDBACK_TEAM_KINDS as readonly string[]).includes(value);
}

export function teamKeyForFeedback(row: FeedbackTeamSource): SundayFeedbackTeamKind | null {
  const direct = row.team_kind ?? row.teamKind ?? null;
  if (isFeedbackTeamKey(direct)) return direct;
  return resolveTeamKind({
    hubTeamId: row.hub_team_id ?? row.hubTeamId ?? null,
    pcoTeamName: row.team_name ?? row.teamName ?? null,
  });
}
