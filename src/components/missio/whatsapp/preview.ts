/** Prefix for the inbox list's last-message line. Inbound has no prefix. */
export function lastPreviewPrefix(thread: {
  lastDirection: "in" | "out" | null;
  lastFromBot?: boolean;
  bot?: { mode: string; active: boolean } | null;
}): string {
  if (thread.lastDirection !== "out") return "";
  if (!thread.lastFromBot) return "You: ";
  // The Bot pill already says the bot has the chat, so don't repeat "Bot:" in the preview.
  if (thread.bot?.mode === "on" && thread.bot.active) return "";
  return "Bot: ";
}
