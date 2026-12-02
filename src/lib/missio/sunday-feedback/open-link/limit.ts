import { NextResponse } from "next/server";
import { clientIp, getRateLimiter, retryAfterSeconds } from "@/lib/rate-limit";

/** Submissions per IP per window. Generous enough for a whole team sharing church wifi, small enough to stop a script. */
export const OPEN_LINK_IP_LIMIT = 20;
export const OPEN_LINK_WINDOW_SECONDS = 600;

/** A 429 when this IP has used up its submissions, else null. */
export async function openLinkLimit(request: Request): Promise<NextResponse | null> {
  const hit = await getRateLimiter().hit(`missio:sunday-feedback-open:${clientIp(request)}`, {
    limit: OPEN_LINK_IP_LIMIT,
    windowSeconds: OPEN_LINK_WINDOW_SECONDS,
  });
  if (hit.allowed) return null;
  return NextResponse.json(
    { error: "Too many tries. Wait a minute, then try again.", code: "rate_limited" },
    { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": String(retryAfterSeconds(hit)) } },
  );
}
