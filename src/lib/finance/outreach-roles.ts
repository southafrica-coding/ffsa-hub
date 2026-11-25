/**
 * Outreach team roles (migration 260). The owner (whoever created the
 * outreach) and the co-leaders they invite run the money; team members
 * are on the trip but don't see the budget on the Hub. They may still
 * log receipts for their own team through the Slack bot.
 */
export const OUTREACH_LEADER_ROLES = ["owner", "co_leader"];

/** Roles that may log expenses through the Slack bot, for that team only. */
export const OUTREACH_LOG_ROLES = ["owner", "co_leader", "team_member"];

export function isOutreachLogRole(role: string | null | undefined): boolean {
  return !!role && OUTREACH_LOG_ROLES.includes(role);
}

export const OUTREACH_ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  co_leader: "Co-leader",
  team_member: "Team member",
};
