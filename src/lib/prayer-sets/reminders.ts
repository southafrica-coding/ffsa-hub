// Which availability-form reminder is due, per rotation and person.
//
// Stages are the rotation's reminder_days_before (default {3,1}) plus the
// closing day (0). Days are counted in South African calendar days between
// "today" and the SAST day of form_closes_at.
//
// reminder_sent_at (jsonb, 517) is keyed by stage: {"3": ts, "1": ts, "0": ts}.
// A stage is stamped only after a send succeeded (or the address is suppressed
// and there is no Slack to fall back on — it would never deliver). A hard
// failure leaves it unstamped so the next run retries.
//
// Catch-up: like vehicle-form-reminders this uses "days left ≤ stage" rather
// than equality, so a missed run still sends. If several stages are due at
// once (form opened late, or a missed day), only the most urgent one is sent
// and the earlier stages it covers are stamped with it, so nobody gets two
// reminders in one day.

import { sastDate, daysBetween } from "./dates";

export const CLOSING_DAY_STAGE = 0;

export type ReminderRotation = {
  status: string;
  gate_enabled: boolean;
  form_opens_at: string | null;
  form_closes_at: string | null;
  reminder_days_before: number[] | null;
};

export function remindersEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PRAYER_SET_REMINDERS_ENABLED === "1";
}

/** Why a rotation gets no reminders at all, or null when it may. */
export function rotationReminderBlock(r: ReminderRotation, now: Date): string | null {
  if (!r.gate_enabled) return "gate_disabled";
  if (r.status !== "availability_open") return "not_open";
  if (!r.form_closes_at) return "no_close_date";
  if (r.form_opens_at && Date.parse(r.form_opens_at) > now.getTime()) return "not_yet_open";
  if (Date.parse(r.form_closes_at) < now.getTime()) return "closed";
  return null;
}

export function daysLeft(r: Pick<ReminderRotation, "form_closes_at">, now: Date): number | null {
  if (!r.form_closes_at) return null;
  return daysBetween(sastDate(now), sastDate(r.form_closes_at));
}

export function rotationStages(r: Pick<ReminderRotation, "reminder_days_before">): number[] {
  const s = new Set<number>([...(r.reminder_days_before ?? [3, 1]), CLOSING_DAY_STAGE]);
  return [...s].sort((a, b) => b - a);
}

/**
 * The stage to send now for one person, and every stage key to stamp with it.
 * null when nothing is due (or everything due was already sent).
 */
export function dueStage(
  r: ReminderRotation,
  sent: Record<string, unknown> | null | undefined,
  now: Date
): { send: string; stamp: string[] } | null {
  if (rotationReminderBlock(r, now)) return null;
  const left = daysLeft(r, now);
  if (left === null || left < 0) return null;
  const due = rotationStages(r).filter((s) => left <= s);
  const already = sent ?? {};
  const unsent = due.filter((s) => already[String(s)] === undefined);
  if (unsent.length === 0) return null;
  // The most urgent due stage is the one with the fewest days.
  const most = Math.min(...due);
  if (already[String(most)] !== undefined) {
    // Today's stage was sent; older unsent stages are superseded, not re-sent.
    return null;
  }
  return { send: String(most), stamp: unsent.map(String) };
}

/** Manual trigger: once per person per SAST day. */
export function manualStageKey(now: Date): string {
  return `manual:${sastDate(now)}`;
}
