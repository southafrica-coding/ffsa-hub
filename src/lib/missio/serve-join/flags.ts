/**
 * Serve-join feature flags. All hard-off in this draft. Jack has to OK a
 * separate change before any of these become true in production.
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
 */
export const SERVE_JOIN_ONRAMP_ENABLED = false as boolean;
export const PCO_MATCH_ENABLED = false as boolean;
export const SERVE_PCO_INVITE_ENABLED = false as boolean;
export const PCO_SUNDAYS_ENABLED = false as boolean;
