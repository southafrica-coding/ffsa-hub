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
