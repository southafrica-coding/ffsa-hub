import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { confirmSubscription } from "@/lib/comms/onramp";
import { previewWritesDisabled } from "@/lib/preview-writes";
import {
  MAIN_LIST_SLUG,
  ONRAMP_CONFIRM_QUERY,
  type OnrampConfirmRedirectState,
  type OnrampConfirmResponse,
} from "@/lib/comms/contracts";
import { verifySubscribeConfirmToken } from "@/lib/tokens/subscribe-confirm";

// Double opt-in step 2 (src/lib/comms/onramp.ts).
//   GET  ?token=…        the link in the email → 303 to /subscribe/<slug>?confirm=ready&token=…
//                        (or confirm=expired|invalid). NEVER writes.
//   POST { token }       JSON → OnrampConfirmResponse. The only place that writes.
//
// Preview deployments share the production database, so they refuse to
// write (status "error"); confirming only works on production.

const PREVIEW: OnrampConfirmResponse = {
  ok: false,
  status: "error",
  message: "This preview deployment cannot change subscriptions.",
};

async function confirm(token: string): Promise<OnrampConfirmResponse> {
  if (previewWritesDisabled()) return PREVIEW;
  return confirmSubscription(token, { admin: createAdminClient });
}

function statusCode(r: OnrampConfirmResponse) {
  if (r.ok) return 200;
  if (r.status === "error") return r === PREVIEW ? 403 : 500;
  if (r.status === "list_unavailable") return 404;
  return 400;
}

// GET never writes — see src/lib/comms/contracts.ts (OnrampConfirmRedirectState).
// Mail scanners prefetch links; only the POST below, sent when the person
// presses the button on the landing page, confirms. This reads the token
// itself (no database) just to pick the landing page's state and slug.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get(ONRAMP_CONFIRM_QUERY.token) ?? "";
  const v = verifySubscribeConfirmToken(token);

  let slug: string = MAIN_LIST_SLUG;
  let state: OnrampConfirmRedirectState;
  if (v.valid) {
    state = "ready";
    slug = v.claims.slug;
  } else {
    state = v.reason === "expired" ? "expired" : "invalid";
  }

  const dest = new URL(`/subscribe/${encodeURIComponent(slug)}`, url.origin);
  dest.searchParams.set(ONRAMP_CONFIRM_QUERY.state, state);
  if (state === "ready") dest.searchParams.set(ONRAMP_CONFIRM_QUERY.token, token);
  const res = NextResponse.redirect(dest, 303);
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}

export async function POST(request: Request) {
  let token = "";
  try {
    const body = (await request.json()) as { token?: unknown };
    token = typeof body?.token === "string" ? body.token : "";
  } catch {
    // fall through: empty token → invalid
  }
  const r = await confirm(token);
  return NextResponse.json(r, { status: statusCode(r), headers: { "Cache-Control": "no-store" } });
}
