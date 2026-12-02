// Cloudflare Turnstile, server side only (#844 review C2; Lead's decision,
// provisional pending Jack). The secret is read by NAME at request time
// (HULC_TURNSTILE_SECRET_KEY); the UI uses the public site key
// (NEXT_PUBLIC_HULC_TURNSTILE_SITE_KEY). Nothing here sets an env var. The
// card fails closed: with HULC_CONNECT_CARD_LIVE on but no secret, or no
// HULC_TURNSTILE_HOSTNAMES, the card is closed (flags.ts hulcConnectCardOpen).

import { HULC_TURNSTILE_ACTION, HULC_TURNSTILE_HOSTNAMES_ENV, HULC_TURNSTILE_SECRET_ENV } from "./contract";

export const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const VERIFY_TIMEOUT_MS = 5000;

export function hulcTurnstileSecret(): string | null {
  const secret = process.env[HULC_TURNSTILE_SECRET_ENV];
  return secret && secret.trim() ? secret.trim() : null;
}

/**
 * Hostnames a valid token may have been issued for: the REQUIRED
 * HULC_TURNSTILE_HOSTNAMES list (comma separated, exact hostnames, no
 * wildcard). There is no fallback to the request's own Host: that header is
 * attacker-influenced, so a missing list closes the card (#844 review D3).
 */
export function allowedTurnstileHostnames(): string[] {
  // '*', empty and whitespace are treated as unset: the card stays closed (404 card_closed).
  return (process.env[HULC_TURNSTILE_HOSTNAMES_ENV] ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h !== "" && h !== "*");
}

export type TurnstileResult = "ok" | "rejected" | "unavailable";

/**
 * "ok": Cloudflare accepted the token. "rejected": it did not (bad, expired
 * or reused). "unavailable": no secret, a network error, a timeout or a
 * non-2xx answer: callers fail closed. Never logs the token or the IP.
 */
export async function verifyTurnstile(token: string, remoteIp: string | null): Promise<TurnstileResult> {
  const secret = hulcTurnstileSecret();
  const hosts = allowedTurnstileHostnames();
  if (!secret || hosts.length === 0) return "unavailable";
  try {
    const form = new URLSearchParams({ secret, response: token });
    if (remoteIp && remoteIp !== "unknown") form.set("remoteip", remoteIp);
    const res = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form,
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) {
      console.error("[hulc] turnstile verify http", res.status);
      return "unavailable";
    }
    const data = (await res.json()) as { success?: unknown; hostname?: unknown; action?: unknown };
    if (data.success !== true) return "rejected";
    // A token issued for another widget action or another site is not ours.
    if (data.action !== HULC_TURNSTILE_ACTION) return "rejected";
    if (!(typeof data.hostname === "string" && hosts.includes(data.hostname.toLowerCase()))) return "rejected";
    return "ok";
  } catch (error) {
    console.error("[hulc] turnstile verify failed", error instanceof Error ? error.name : "error");
    return "unavailable";
  }
}
