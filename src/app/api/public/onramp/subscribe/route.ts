import { NextResponse } from "next/server";
import { requestSubscription } from "@/lib/comms/onramp";
import { defaultOnrampDeps, requestContext } from "@/lib/comms/onramp-deps";
import type { OnrampSubscribeResponse } from "@/lib/comms/contracts";

// POST /api/public/onramp/subscribe — public, unauthenticated.
// Body: OnrampSubscribeRequest (src/lib/comms/contracts.ts).
//
// Double opt-in step 1: validates, rate-limits, drops honeypot bots and
// sends the confirmation email. Writes nothing to contacts — see
// src/lib/comms/onramp.ts.
export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    body = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return NextResponse.json<OnrampSubscribeResponse>(
      { ok: false, error: "invalid", message: "Invalid request." },
      { status: 400 }
    );
  }

  const result = await requestSubscription(body, requestContext(request), defaultOnrampDeps());
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if (!result.body.ok && result.body.retryAfter) headers["Retry-After"] = String(result.body.retryAfter);
  return NextResponse.json(result.body, { status: result.status, headers });
}
