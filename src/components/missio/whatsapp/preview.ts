/** Prefix for the inbox list's last-message line. Inbound has no prefix. */
export function lastPreviewPrefix(thread: { lastDirection: "in" | "out" | null; lastFromBot?: boolean }): string {
  if (thread.lastDirection !== "out") return "";
  return thread.lastFromBot ? "Bot: " : "You: ";
}
