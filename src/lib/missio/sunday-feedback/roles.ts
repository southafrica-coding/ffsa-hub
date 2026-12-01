/**
 * Who may see the Last Sunday debrief. Matches 472 RLS
 * (pastor and org admin). Team leaders, coaches and house-church
 * leaders never see it. Lives here so we don’t edit access.ts.
 */
export function canSeeSundayFeedbackDebrief(roles: readonly string[] | null | undefined): boolean {
  if (!roles) return false;
  return roles.includes("pastor") || roles.includes("admin");
}
