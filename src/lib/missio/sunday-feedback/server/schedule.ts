/**
 * Missio Sunday feedback schedule, in Africa/Johannesburg (SAST, UTC+2, no DST).
 *
 *   Mon 08:00  send      each confirmed lead gets a personal link
 *   Mon 18:00  remind    anyone who hasn't replied gets a fresh link
 *   Tue 08:00  summary   one pastors' summary, listing anyone still missing
 *
 * The cron routes are in vercel.json (UTC expressions below). Each step also
 * checks its own window here, so a manual or late call on the wrong day does
 * nothing:
 *   send     Mon 08:00 – Tue 07:59  (a retry may run until the summary)
 *   remind   Mon 18:00 – Tue 07:59  (never after the summary has run)
 *   summary  Tue 08:00 – Sat 23:59
 * All three steps work on the same Sunday: feedbackSunday() is the Sunday
 * before today in SAST, which is the day before on Monday and two days
 * before on Tuesday. Links expire on the Saturday after the service at
 * 23:59:59 SAST. A reminder skips anyone sent a link in the last
 * REMIND_MIN_GAP_MS, so a retried Monday send isn't followed by an
 * immediate reminder.
 */

export const SUNDAY_FEEDBACK_TZ = "Africa/Johannesburg";
/** SAST is a fixed UTC+2 (South Africa has no daylight saving). */
const SAST_OFFSET_HOURS = 2;

export type SundayFeedbackStep = "send" | "remind" | "summary";

/** UTC cron expressions, as in vercel.json (SAST is UTC+2): Mon 08:00, Mon 18:00, Tue 08:00. */
export const SUNDAY_FEEDBACK_CRON_SCHEDULES: Readonly<Record<SundayFeedbackStep, string>> = {
  send: "0 6 * * 1",
  remind: "0 16 * * 1",
  summary: "0 6 * * 2",
};

/** A reminder skips invites whose link went out less than this long ago. */
export const REMIND_MIN_GAP_MS = 2 * 60 * 60 * 1000;

export type SastParts = { date: string; weekday: number; hour: number };

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Civil date (YYYY-MM-DD), weekday (0 = Sunday) and hour in SAST. */
export function sastParts(now: Date): SastParts {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: SUNDAY_FEEDBACK_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    date: `${pick("year")}-${pick("month")}-${pick("day")}`,
    weekday: Math.max(0, WEEKDAYS.indexOf(pick("weekday"))),
    hour: Number(pick("hour")),
  };
}

export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

/**
 * The Sunday this week's feedback is about: the most recent Sunday strictly
 * before today in SAST. On a Sunday that is the previous Sunday (today's
 * service isn't over yet).
 */
export function feedbackSunday(now: Date): string {
  const { date, weekday } = sastParts(now);
  return addDays(date, -(weekday === 0 ? 7 : weekday));
}

/** Whether `step` may run at `now`. See the windows above. */
export function inStepWindow(step: SundayFeedbackStep, now: Date): boolean {
  const { weekday, hour } = sastParts(now);
  if (step === "send") return (weekday === 1 && hour >= 8) || (weekday === 2 && hour < 8);
  if (step === "remind") return (weekday === 1 && hour >= 18) || (weekday === 2 && hour < 8);
  return (weekday === 2 && hour >= 8) || weekday === 3 || weekday === 4 || weekday === 5 || weekday === 6;
}

/** Saturday 23:59:59 SAST after the service date, as an ISO UTC string. */
export function inviteExpiresAt(serviceDate: string): string {
  const [y, m, d] = serviceDate.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + 6, 23 - SAST_OFFSET_HOURS, 59, 59)).toISOString();
}

/** SAST civil date of an ISO timestamp (e.g. a PCO plan sort_date). */
export function sastDateOf(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return sastParts(at).date;
}

/** "Sunday 29 November", for the WhatsApp template and the summary. */
export function serviceDateLabel(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const utc = new Date(Date.UTC(y!, m! - 1, d!));
  const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(utc);
  const rest = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(utc);
  return `${weekday} ${rest}`;
}

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar date that falls on a Sunday. */
export function isSundayDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const utc = new Date(Date.UTC(y!, m! - 1, d!));
  return utc.toISOString().slice(0, 10) === value && utc.getUTCDay() === 0;
}
