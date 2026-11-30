// Vercel cron routes: allow a call only with `Authorization: Bearer <CRON_SECRET>`.
// With no CRON_SECRET set, every call is refused (fail closed), and the compare is
// timing-safe so the secret can't be guessed a character at a time.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const digest = (s: string) => createHash("sha256").update(s).digest();

export function cronAuthorized(request: Request, env: NodeJS.ProcessEnv = process.env): boolean {
  const secret = env.CRON_SECRET;
  if (!secret) return false;
  const given = request.headers.get("authorization") ?? "";
  // Hashing first makes both sides the same length, as timingSafeEqual needs.
  return timingSafeEqual(digest(given), digest(`Bearer ${secret}`));
}

// ── Drip token ────────────────────────────────────────────────────────────────
// The Supabase pg_cron job `campaign-drip-send` calls /api/cron/send-scheduled
// through pg_net, whose request queue (net.http_request_queue) is readable by
// PUBLIC on hosted Supabase. So the job must not send the shared CRON_SECRET.
// It sends a short-lived HMAC instead:
//
//   Authorization: Drip <w>.<hex>
//   w   = floor(unix seconds / 300)          (a 5-minute window)
//   hex = hex(HMAC-SHA256(key = CRON_SECRET, message = "drip:" || w))
//
// which pgcrypto builds as
//   encode(hmac('drip:' || w, <vault ffsa_cron_secret>, 'sha256'), 'hex').
// The token only works on send-scheduled, and only for the window it names
// plus one either side (queue delay and clock skew), so a token read from the
// queue can at most re-trigger this idempotent, self-throttling endpoint for
// a few minutes.

export const DRIP_WINDOW_SECONDS = 300;

export function dripWindow(nowMs: number): number {
  return Math.floor(nowMs / 1000 / DRIP_WINDOW_SECONDS);
}

/** The token for window `w`. Exported for tests and for parity with the SQL. */
export function dripToken(secret: string, w: number): string {
  return `${w}.${createHmac("sha256", secret).update(`drip:${w}`).digest("hex")}`;
}

const DRIP_HEADER = /^Drip (\d{1,12})\.([0-9a-f]{64})$/;

export function dripTokenAuthorized(
  request: Request,
  env: NodeJS.ProcessEnv = process.env,
  nowMs: number = Date.now()
): boolean {
  const secret = env.CRON_SECRET;
  if (!secret) return false;
  const match = DRIP_HEADER.exec(request.headers.get("authorization") ?? "");
  if (!match) return false;
  const w = Number(match[1]);
  const current = dripWindow(nowMs);
  if (!Number.isSafeInteger(w) || w < current - 1 || w > current + 1) return false;
  const expected = Buffer.from(dripToken(secret, w).split(".")[1], "hex");
  return timingSafeEqual(Buffer.from(match[2], "hex"), expected);
}

/** send-scheduled: the Vercel cron bearer, or a pg_cron drip token. */
export function sendScheduledAuthorized(
  request: Request,
  env: NodeJS.ProcessEnv = process.env,
  nowMs: number = Date.now()
): boolean {
  return cronAuthorized(request, env) || dripTokenAuthorized(request, env, nowMs);
}
