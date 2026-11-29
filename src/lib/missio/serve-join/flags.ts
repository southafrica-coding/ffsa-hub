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
 */
export const SERVE_JOIN_ONRAMP_ENABLED = false as boolean;
export const PCO_MATCH_ENABLED = false as boolean;
export const SERVE_PCO_INVITE_ENABLED = false as boolean;
