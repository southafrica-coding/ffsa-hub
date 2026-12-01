import { PCO_SUNDAYS_ENABLED } from "@/lib/missio/serve-join/flags";

/**
 * Missio Sunday team-lead feedback: the public form, the token submit route,
 * the pastors' debrief and summary, and the Mon 08:00 / Mon 18:00 / Tue 08:00 steps.
 * HARD-OFF in this draft.
 *
 * MISSIO_SUNDAY_FEEDBACK_ENABLED is a constant, like serve-join/flags.ts, so a
 * stray env value on a deployment can't switch it on. Jack has to OK a
 * separate change before it becomes true. Even then everything stays off
 * unless PCO_SUNDAYS_ENABLED (serve-join/flags.ts) is on too, because the
 * leads come from the Planning Center Sunday plan.
 *
 * Backend owns this file (it replaces Hub UI's env-based draft of the same
 * name). missioSundayFeedbackEnabled() keeps its signature; the env argument
 * is accepted for compatibility and ignored.
 */
export const MISSIO_SUNDAY_FEEDBACK_ENABLED = false as boolean;

export type EnvMap = Record<string, string | undefined>;

export type SundayFeedbackFlags = {
  /** Defaults to MISSIO_SUNDAY_FEEDBACK_ENABLED. Tests only. */
  feedbackEnabled?: boolean;
  /** Defaults to PCO_SUNDAYS_ENABLED. Tests only. */
  pcoSundaysEnabled?: boolean;
};

/** True only when both switches are on. */
export function sundayFeedbackActive(flags: SundayFeedbackFlags = {}): boolean {
  const feedback = flags.feedbackEnabled ?? MISSIO_SUNDAY_FEEDBACK_ENABLED;
  const sundays = flags.pcoSundaysEnabled ?? PCO_SUNDAYS_ENABLED;
  return feedback === true && sundays === true;
}

/** Same as sundayFeedbackActive(). `env` is ignored (kept for Hub UI's call sites). */
export function missioSundayFeedbackEnabled(env?: EnvMap, flags: SundayFeedbackFlags = {}): boolean {
  void env;
  return sundayFeedbackActive(flags);
}
