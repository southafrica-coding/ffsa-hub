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
 * Who can read the team feedback (GET /api/missio/sundays/feedback-entries and
 * /feedback-summary) and send a reminder (POST /api/missio/sunday-feedback/remind):
 * pastors only (Jack's decision). Org admins, coaches and team leaders can't.
 * The Last Sunday debrief page above keeps its own pair. 472's RLS still lets an
 * admin read the table directly; these routes are what is closed to them.
 */
export const SUNDAY_FEEDBACK_TEAM_FEEDBACK_ROLES = ["pastor"] as const;

export function canReadTeamFeedback(roles: readonly string[] | null | undefined): boolean {
  if (!roles) return false;
  return SUNDAY_FEEDBACK_TEAM_FEEDBACK_ROLES.some((role) => roles.includes(role));
}

export const SUNDAY_FEEDBACK_REMIND_ROLES = SUNDAY_FEEDBACK_TEAM_FEEDBACK_ROLES;

/**
 * The seam for a later "a team leader can remind their own team only" rule.
 * Today it only answers for pastors and ignores the team. When
 * team leaders are allowed, add "team_leader" to SUNDAY_FEEDBACK_REMIND_ROLES and
 * make this check that the caller leads `team` (it already receives the team key).
 * Not implemented on purpose.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- `team` is the seam: unused until the own-team rule exists
export function canRemindTeam(roles: readonly string[] | null | undefined, _team: string): boolean {
  return canReadTeamFeedback(roles);
}
