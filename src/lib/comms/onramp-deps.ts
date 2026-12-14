// Production wiring for the on-ramp helpers. Kept apart from onramp.ts so
// the unit tests can import the logic without the admin client or Resend.
import { createAdminClient } from "@/lib/supabase/admin";
import { sendViaResend } from "@/lib/email/resend-send";
import { getRateLimiter, clientIp } from "@/lib/rate-limit";
import type { OnrampDeps, RequestContext } from "@/lib/comms/onramp";

export function defaultOnrampDeps(): OnrampDeps {
  return { admin: createAdminClient, send: sendViaResend, limiter: getRateLimiter };
}

export function requestContext(request: Request): RequestContext {
  const ip = clientIp(request);
  return { ip: ip === "unknown" ? null : ip, userAgent: request.headers.get("user-agent") };
}
