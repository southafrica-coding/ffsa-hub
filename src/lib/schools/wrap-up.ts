// School wrap-up: record who graduated once a school has ended.
// Pure and client-safe — the Overview, Training list, wrap-up screen and
// the API all call the same helpers so the prompt, the list and the
// confirm summary always agree.

export const WRAP_UP_STATUSES = [
  "graduated",
  "decided_to_leave",
  "did_not_graduate",
] as const;

export type WrapUpStatus = (typeof WRAP_UP_STATUSES)[number];

export type WrapUpOutcome = { id: string; status: WrapUpStatus };

export const WRAP_UP_STATUS_LABELS: Record<WrapUpStatus, string> = {
  graduated: "Graduated",
  decided_to_leave: "Left early",
  did_not_graduate: "Didn’t graduate",
};

/** Statuses that stamp completed_at and need the manage gate on PUT. */
export const OUTCOME_STATUSES = [
  "graduated",
  "completed",
  "decided_to_leave",
  "did_not_graduate",
] as const;

export function isWrapUpStatus(status: string): status is WrapUpStatus {
  return (WRAP_UP_STATUSES as readonly string[]).includes(status);
}

export function isOutcomeStatus(status: string): boolean {
  return (OUTCOME_STATUSES as readonly string[]).includes(status);
}

/** Latest dated course end, ignoring archived courses. */
export function schoolEndDate(
  courses: Array<{ end_date: string | null; status?: string | null }>
): string | null {
  const dates = courses
    .filter((c) => c.end_date && c.status !== "archived")
    .map((c) => c.end_date as string);
  if (dates.length === 0) return null;
  return dates.reduce((a, b) => (a > b ? a : b));
}

/** The day after the end date (end_date itself still counts as running). */
export function schoolHasEnded(endDate: string | null, today: string): boolean {
  return !!endDate && endDate < today;
}

export function needsWrapUp(input: {
  endDate: string | null;
  wrappedUpAt: string | null;
  arrivedCount: number;
  today: string;
}): boolean {
  return (
    !input.wrappedUpAt &&
    input.arrivedCount > 0 &&
    schoolHasEnded(input.endDate, input.today)
  );
}

/** Same condition as the Needs You prompt: the day after the end date, still outstanding. */
export function reminderDue(input: {
  endDate: string | null;
  wrappedUpAt: string | null;
  arrivedCount: number;
  today: string;
}): boolean {
  return needsWrapUp(input);
}

export function defaultOutcomes(enrollmentIds: string[]): WrapUpOutcome[] {
  return enrollmentIds.map((id) => ({ id, status: "graduated" as const }));
}

export type OutcomeSummary = {
  graduated: number;
  left: number;
  didnt: number;
  total: number;
};

export function summarizeOutcomes(outcomes: WrapUpOutcome[]): OutcomeSummary {
  const summary: OutcomeSummary = { graduated: 0, left: 0, didnt: 0, total: outcomes.length };
  for (const o of outcomes) {
    if (o.status === "graduated") summary.graduated += 1;
    else if (o.status === "decided_to_leave") summary.left += 1;
    else if (o.status === "did_not_graduate") summary.didnt += 1;
  }
  return summary;
}

export function summaryLine(s: OutcomeSummary): string {
  const parts = [`${s.graduated} graduating`];
  if (s.left) parts.push(`${s.left} left early`);
  if (s.didnt) parts.push(`${s.didnt} didn’t graduate`);
  return parts.join(" · ");
}

export function confirmCopy(s: OutcomeSummary, endDate: string): string {
  const date = `${formatEndedOn(endDate)} ${endDate.slice(0, 4)}`;
  const parts: string[] = [];
  if (s.graduated) {
    parts.push(
      `${s.graduated} ${s.graduated === 1 ? "student" : "students"} will be marked Graduated`
    );
  }
  if (s.left) parts.push(`${s.left} Left early`);
  if (s.didnt) parts.push(`${s.didnt} Didn’t graduate`);
  const who =
    parts.length <= 1
      ? (parts[0] ?? "No outcomes")
      : parts.length === 2
        ? `${parts[0]} and ${parts[1]}`
        : `${parts[0]}, ${parts[1]}, and ${parts[2]}`;
  return `${who}. Their completion date will be ${date}.`;
}

/** Noon on the school end date in Africa/Johannesburg, for completed_at.
 *  Midnight SAST is still the previous calendar day in UTC, and PostgREST
 *  returns timestamptz in UTC, so a `.slice(0, 10)` would show the day
 *  before. Noon SAST stays on the same date after a UTC round-trip. */
export function wrapUpCompletedAt(endDate: string): string {
  return `${endDate}T12:00:00.000+02:00`;
}

export function formatEndedOn(endDate: string): string {
  return new Date(`${endDate}T00:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });
}

export function wrapUpNeedsYouCopy(input: { endDate: string; arrivedCount: number }): string {
  const n = input.arrivedCount;
  const students = n === 1 ? "1 student" : `${n} students`;
  return `This school ended ${formatEndedOn(input.endDate)}. Record outcomes for ${students}.`;
}

export type WrapUpValidation =
  | { ok: true }
  | { ok: false; status: 400 | 409; error: string };

/**
 * The API's pre-RPC checks. Outcomes must be exactly the arrived, not-removed
 * enrolments on this school — no extras, no omissions.
 */
export function validateWrapUpPayload(input: {
  today: string;
  endDate: string | null;
  wrappedUpAt: string | null;
  arrivedIds: string[];
  outcomes: WrapUpOutcome[];
}): WrapUpValidation {
  if (input.wrappedUpAt) {
    return { ok: false, status: 409, error: "This school has already been wrapped up." };
  }
  if (!schoolHasEnded(input.endDate, input.today)) {
    return { ok: false, status: 400, error: "This school has not ended yet." };
  }
  if (input.arrivedIds.length === 0) {
    return { ok: false, status: 400, error: "There are no arrived students to wrap up." };
  }
  if (input.outcomes.length === 0) {
    return { ok: false, status: 400, error: "Outcomes are required." };
  }
  const seen = new Set<string>();
  for (const o of input.outcomes) {
    if (!o.id || !isWrapUpStatus(o.status)) {
      return { ok: false, status: 400, error: "Each outcome needs a student and a valid status." };
    }
    if (seen.has(o.id)) {
      return { ok: false, status: 400, error: "Each student can only appear once." };
    }
    seen.add(o.id);
  }
  const expected = [...input.arrivedIds].sort();
  const got = [...seen].sort();
  if (expected.length !== got.length || expected.some((id, i) => id !== got[i])) {
    return {
      ok: false,
      status: 400,
      error: "Outcomes must include every student who arrived, and only those students.",
    };
  }
  return { ok: true };
}

/** On-screen badge for an enrolment status, including wrap-up outcomes. */
export function enrollmentStatusDisplay(status: string): string {
  if (isWrapUpStatus(status)) return WRAP_UP_STATUS_LABELS[status];
  if (status === "completed") return "Graduated";
  if (status === "waiting_for_arrival") return "Waiting for arrival";
  if (status === "arrived") return "Arrived";
  if (status === "dismissed") return "Dismissed";
  return status.replace(/_/g, " ");
}

export function remindersEnabled(env: object = process.env): boolean {
  const v = (env as { SCHOOL_WRAP_UP_REMINDERS?: string }).SCHOOL_WRAP_UP_REMINDERS?.trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

/** YYYY-MM-DD in Africa/Johannesburg, the zone school end dates are judged in. */
export function todayInJohannesburg(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });
}
