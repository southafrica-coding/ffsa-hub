/**
 * Who may see the Last Sunday debrief. Matches 472 RLS
 * (pastor and org admin). Team leaders, coaches and house-church
 * leaders never see it. Lives here so we don’t edit access.ts.
 */
export const SUNDAY_FEEDBACK_DEBRIEF_ROLES = ["pastor", "admin"] as const;

export function canSeeSundayFeedbackDebrief(roles: readonly string[] | null | undefined): boolean {
  if (!roles) return false;
  return SUNDAY_FEEDBACK_DEBRIEF_ROLES.some((role) => roles.includes(role));
}

/**
 * Who can send a team lead a reminder (POST /api/missio/sunday-feedback/remind):
 * the same pair as the read route (pastors and org admins). Coaches and team
 * leaders can't, for now.
 */
export const SUNDAY_FEEDBACK_REMIND_ROLES = SUNDAY_FEEDBACK_DEBRIEF_ROLES;

/**
 * The seam for a later "a team leader can remind their own team only" rule.
 * Today it only answers for the pastor/admin pair and ignores the team. When
 * team leaders are allowed, add "team_leader" to SUNDAY_FEEDBACK_REMIND_ROLES and
 * make this check that the caller leads `team` (it already receives the team key).
 * Not implemented on purpose.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- `team` is the seam: unused until the own-team rule exists
export function canRemindTeam(roles: readonly string[] | null | undefined, _team: string): boolean {
  return canSeeSundayFeedbackDebrief(roles);
}
