/**
 * Serve-join feature flags.
 *
 * SERVE_JOIN_ONRAMP_ENABLED, PCO_MATCH_ENABLED and SERVE_PCO_INVITE_ENABLED
 * stay hard-off in this draft. Jack has to OK a separate change before any of
 * those become true in production.
 *
 * SERVE_JOIN_ONRAMP_ENABLED — WhatsApp “I’m new” / “I want to serve” issues a
 * personal form link after asking for a name. Needs migration 426 applied.
 * PCO_MATCH_ENABLED — live Planning Center People API lookup on submit.
 * SERVE_PCO_INVITE_ENABLED — outbound WhatsApp PCO signup invite. Needs a
 * Meta-approved Utility template, opt-in, and Church Center URL from Jack.
 * Never send that invite from this draft.
 * PCO_SUNDAYS_ENABLED — read-only Planning Center Services loader for the next
 * Missio Sunday plan (teams, positions, needed/filled counts). Needs PCO_APP_ID
 * and PCO_SECRET on the deployment. Never writes to Planning Center.
 *
 * PCO_SUNDAYS_ENABLED is an env flag, same pattern as isMissioWaJoinEnabled
 * (#805): on only when the exact string "true" is set. Unset, "TRUE", " true",
 * "1", and any other value are off. Read at request time through
 * isPcoSundaysEnabled() — never a module-level const — so the runtime env is
 * what counts, and Next cannot bake a build-time boolean into the server
 * bundle. The env object is passed in so the access is not a static
 * process.env.PCO_SUNDAYS_ENABLED member that webpack would replace.
 * Merging a PR that adds this check leaves the roster off until the env is set.
 * The loaders already fail safe (no PCO calls) when PCO_APP_ID or PCO_SECRET
 * is missing.
 */
export const SERVE_JOIN_ONRAMP_ENABLED = false as boolean;
export const PCO_MATCH_ENABLED = false as boolean;
export const SERVE_PCO_INVITE_ENABLED = false as boolean;

type Env = Record<string, string | undefined>;

/** On only when PCO_SUNDAYS_ENABLED is the exact string "true". */
export function isPcoSundaysEnabled(env: Env = process.env): boolean {
  return env.PCO_SUNDAYS_ENABLED === "true";
}
