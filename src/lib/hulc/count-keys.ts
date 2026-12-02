// INTERIM idempotency for POST /nights/:id/counts { delta, idempotencyKey }.
//
// Data has no idempotent add-to-count RPC yet (the ask is hulc_add_count in
// to-hub-data-delta3.md). Until it lands, a key is remembered best-effort in
// the app-wide shared limiter (Postgres rate_limit_hit, migration 280):
//
//   reserve the key   -> apply the delta -> done
//                        \-> apply failed: RELEASE the key, so the same key
//                            can be retried (a failed add is never swallowed)
//
// Why not "apply, then record": two requests with the same key in flight
// would both apply. Reserving first closes that; releasing on failure closes
// the opposite hole.
//
// What it does NOT give you (so do not rely on it for money-grade counting):
//   - the limiter fails OPEN when the database or migration 280 is missing:
//     then there is no dedupe, which is the old double-count risk;
//   - a crash between reserve and apply loses that add, and the client sends
//     one SUMMED batch per key, so it loses the whole batch (the retry is told
//     "already counted");
//   - the window is a fixed, epoch-aligned 24 h bucket whose edge is 02:00
//     SAST, so a retry across 02:00 counts again (double-counts);
//   - if the limiter is down when a failed add RELEASES its key, the key can
//     stay marked "seen" (the retry is then swallowed) until the window ends.
// Goes away with the legacy { value } path once UI sends deltas with keys and
// Data's hulc_add_count (migration 484) is swapped in; interim only, fine for
// a flag-off merge, not for the card going live.
// The key is scoped to the caller, the night and the kind, so nobody can
// reserve someone else's key.

import "server-only";

import { getRateLimiter, hashRateLimitKey } from "@/lib/rate-limit";
import type { Client } from "./store";

export const HULC_COUNT_KEY_WINDOW_SECONDS = 24 * 60 * 60;

const scoped = (userId: string, nightId: string, kind: string, key: string) => `hulc:count:${userId}:${nightId}:${kind}:${key}`;

/** "new": go ahead and add. "seen": already added (or being added): do nothing. */
export async function reserveCountKey(userId: string, nightId: string, kind: string, key: string): Promise<"new" | "seen"> {
  try {
    const hit = await getRateLimiter().hit(scoped(userId, nightId, kind, key), { limit: 1, windowSeconds: HULC_COUNT_KEY_WINDOW_SECONDS });
    return hit.allowed ? "new" : "seen";
  } catch {
    console.error("[hulc] count key limiter unavailable");
    return "new";
  }
}

/** Give the key back after a failed add. Best effort; logs by name only. */
export async function releaseCountKey(admin: Client, userId: string, nightId: string, kind: string, key: string): Promise<void> {
  try {
    const { error } = await admin.from("rate_limit_hits").delete().eq("key", await hashRateLimitKey(scoped(userId, nightId, kind, key)));
    if (error) console.error("[hulc] count key release failed", error.code ?? "error");
  } catch {
    console.error("[hulc] count key release failed");
  }
}
