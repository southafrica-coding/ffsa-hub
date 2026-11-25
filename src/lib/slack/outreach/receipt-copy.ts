/** User-facing Slack copy when someone may not log a receipt or ask about the budget. */

export function noLoggableTeamsText(): string {
  return "You're not a member of any outreach team, so I can't log receipts for you.";
}

export function cannotLogForTeamText(teamName: string, leaderNames: string[]): string {
  if (leaderNames.length) {
    return `You're not on ${teamName}, so I can't log its expenses. Ask ${leaderNames.join(" or ")}, or send them the photo.`;
  }
  return `You're not on ${teamName}, so I can't log its expenses.`;
}

export function cannotLogClickText(leaderNames: string[]): string {
  return leaderNames.length
    ? `You're not on this team, so you can't log its expenses. Ask ${leaderNames.join(" or ")}.`
    : "You're not on this team, so you can't log its expenses.";
}

export function memberBudgetAskText(teamName?: string | null): string {
  return teamName
    ? `I can log receipts for you — send a photo of the slip. *${teamName}*'s budget questions are for its owner and co-leaders.`
    : "I can log receipts for you — send a photo of the slip. Budget questions are for each team's owner and co-leaders.";
}
