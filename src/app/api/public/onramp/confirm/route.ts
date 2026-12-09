import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { confirmSubscription } from "@/lib/comms/onramp";
import { previewWritesDisabled } from "@/lib/preview-writes";
import { MAIN_LIST_SLUG, type OnrampConfirmResponse } from "@/lib/comms/contracts";

// Double opt-in step 2 (src/lib/comms/onramp.ts).
//   GET  ?token=…        the link in the email → 303 to /subscribe/<slug>?confirm=<status>
//   POST { token }       JSON → OnrampConfirmResponse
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

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token") ?? "";
  const r = await confirm(token);
  const slug = r.ok ? r.slug : MAIN_LIST_SLUG;
  const dest = new URL(`/subscribe/${encodeURIComponent(slug)}`, url.origin);
  dest.searchParams.set("confirm", r.status);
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
