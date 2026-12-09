import { inviteExpiresAt, isSundayDate, sastParts } from "../server/schedule";

export type OpenSundayCheck =
  | { ok: true; sunday: string }
  | { ok: false; reason: "invalid" | "future" | "expired" };

/**
 * Which Sundays an open link accepts. The date must be a real Sunday, no later
 * than today in SAST (today's service counts), and not past the same
 * Saturday 23:59:59 SAST that the personal links expire on.
 */
export function checkOpenSunday(raw: unknown, now: Date = new Date()): OpenSundayCheck {
  if (typeof raw !== "string" || !isSundayDate(raw)) return { ok: false, reason: "invalid" };
  if (raw > sastParts(now).date) return { ok: false, reason: "future" };
  if (now.getTime() > Date.parse(inviteExpiresAt(raw))) return { ok: false, reason: "expired" };
  return { ok: true, sunday: raw };
}
