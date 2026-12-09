import { isPcoSundaysEnabled } from "@/lib/missio/serve-join/flags";
import { isOpenLinkEnabled } from "./open-link/flags";

/**
 * Missio Sunday team-lead feedback: the public form, the token submit route,
 * the pastors' debrief and summary, and the Mon 08:00 / Mon 18:00 / Tue 08:00 steps.
 *
 * On only when MISSIO_SUNDAY_FEEDBACK_ENABLED is the exact string "true", and
 * PCO_SUNDAYS_ENABLED is also the exact string "true" (leads come from the
 * Planning Center Sunday plan). Unset, "TRUE", " true", "1", and any other
 * value are off. Same pattern as isMissioWaJoinEnabled (#805).
 *
 * Read at request time through isMissioSundayFeedbackEnabled() /
 * sundayFeedbackActive() / missioSundayFeedbackEnabled() — never a
 * module-level const — so the runtime env is what counts, and Next cannot
 * bake a build-time boolean into a bundle. The env object is passed in so
 * the access is not a static process.env.MISSIO_SUNDAY_FEEDBACK_ENABLED
 * member that webpack would replace. There is no NEXT_PUBLIC_ name.
 *
 * Merging a PR that adds this check leaves everything off until both env
 * values are set to "true" on the deployment and it is redeployed. Client
 * components do not read these flags; server pages pass booleans down.
 */
export type EnvMap = Record<string, string | undefined>;

export type SundayFeedbackFlags = {
  /** Overrides the feedback env. Tests only. */
  feedbackEnabled?: boolean;
  /** Overrides the PCO Sundays env. Tests only. */
  pcoSundaysEnabled?: boolean;
  /** Overrides the open-link env. Tests only. */
  openLinkEnabled?: boolean;
};

/** On only when MISSIO_SUNDAY_FEEDBACK_ENABLED is the exact string "true". */
export function isMissioSundayFeedbackEnabled(env: EnvMap = process.env): boolean {
  return env.MISSIO_SUNDAY_FEEDBACK_ENABLED === "true";
}

/** True only when both env flags are on (or the test overrides say so). */
export function sundayFeedbackActive(flags: SundayFeedbackFlags = {}, env: EnvMap = process.env): boolean {
  const feedback = flags.feedbackEnabled ?? isMissioSundayFeedbackEnabled(env);
  const sundays = flags.pcoSundaysEnabled ?? isPcoSundaysEnabled(env);
  return feedback === true && sundays === true;
}

/**
 * Same as sundayFeedbackActive(). `env`, when passed, is the source for both
 * flags unless a test override is set in `flags`.
 */
export function missioSundayFeedbackEnabled(env?: EnvMap, flags: SundayFeedbackFlags = {}): boolean {
  return sundayFeedbackActive(flags, env ?? process.env);
}

/**
 * The READ side: the pastors' summary, the Tuesday summary step and the entries
 * read path. On when the WhatsApp feedback is active OR the open link is on
 * (MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED, exact "true"), so Jack can use the
 * open link alone. This never turns on sending: the Monday send and the
 * Monday reminder still use sundayFeedbackActive() (both WhatsApp/PCO flags).
 */
export function sundayFeedbackSummaryActive(flags: SundayFeedbackFlags = {}, env: EnvMap = process.env): boolean {
  if (sundayFeedbackActive(flags, env)) return true;
  return (flags.openLinkEnabled ?? isOpenLinkEnabled(env)) === true;
}
