import { HULC_CONNECT_LIVE_FLAG, HULC_FOLLOW_UP_FLAG } from "./contract";
import { allowedTurnstileHostnames, hulcTurnstileSecret } from "./turnstile";

// Both flags are read on every call (request time), never cached at module
// load, and are on only for the exact string "true". Nothing in the repo sets
// them; default is off everywhere.

/** Signed-in HULC Follow-up (service routes, department hook, HULC landing). */
export function hulcFollowUpEnabled(): boolean {
  return process.env[HULC_FOLLOW_UP_FLAG] === "true";
}

/** Live public connect card. Stays off until POPIA sign-off on the wording and the under-18 rule. */
export function hulcConnectCardLive(): boolean {
  return process.env[HULC_CONNECT_LIVE_FLAG] === "true";
}

/**
 * The card is open only when the flag is on AND the Turnstile secret AND the
 * allowed hostname list (HULC_TURNSTILE_HOSTNAMES) are set: it cannot go live
 * without the bot check (fail closed, #844 review C2 / D3).
 */
export function hulcConnectCardOpen(): boolean {
  return hulcConnectCardLive() && hulcTurnstileSecret() != null && allowedTurnstileHostnames().length > 0;
}
