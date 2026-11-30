import { NextResponse } from "next/server";
import { clientIp, getRateLimiter, retryAfterSeconds, type RateLimitResult } from "@/lib/rate-limit";

function limited(result: RateLimitResult, message: string) {
  return NextResponse.json(
    { error: message, code: "rate_limited" },
    {
      status: 429,
      headers: {
        "Cache-Control": "no-store",
        "Retry-After": String(retryAfterSeconds(result)),
      },
    }
  );
}

/**
 * Public join form reads and submits. Writes are limited per token hash first
 * (never the raw token), then a high per-IP ceiling so a shared church
 * network is not locked out.
 */
export async function serveJoinLimit(
  request: Request,
  bucket: "read" | "write",
  tokenHash?: string
): Promise<NextResponse | null> {
  const message = "Too many tries. Wait a minute, then open the form again.";
  if (bucket === "write" && tokenHash) {
    const tokenHit = await getRateLimiter().hit(`serve:missio:join:write:token:${tokenHash}`, {
      limit: 8,
      windowSeconds: 600,
    });
    if (!tokenHit.allowed) return limited(tokenHit, message);
  }
  const ip = clientIp(request);
  const ipHit = await getRateLimiter().hit(`serve:missio:join:${bucket}:${ip}`, {
    limit: bucket === "write" ? 20 : 80,
    windowSeconds: 600,
  });
  if (!ipHit.allowed) return limited(ipHit, message);
  if (bucket === "read" && tokenHash) {
    const tokenHit = await getRateLimiter().hit(`serve:missio:join:read:token:${tokenHash}`, {
      limit: 80,
      windowSeconds: 600,
    });
    if (!tokenHit.allowed) return limited(tokenHit, message);
  }
  return null;
}

export async function pastorServeSignupsLimit(userId: string): Promise<NextResponse | null> {
  const hit = await getRateLimiter().hit(`missio:serve-signups:${userId}`, { limit: 30, windowSeconds: 60 });
  if (hit.allowed) return null;
  return limited(hit, "Too many changes. Try again shortly.");
}
