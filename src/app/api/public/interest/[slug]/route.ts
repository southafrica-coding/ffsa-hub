import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp, getRateLimiter } from "@/lib/rate-limit";
import { supabaseInterestContactOps, supabaseInterestStore } from "@/lib/interest/data";
import { closedView, pageState, submitInterest } from "@/lib/interest/submit";
import { INTEREST_SRC_PARAM, type InterestSubmitResponse } from "@/lib/interest/contracts";
import { interestPreviewWriteRefusal, PREVIEW_PUBLIC_MESSAGE } from "@/lib/interest/route-guard";

// /api/public/interest/:slug — public, no login (/api/public is already
// public in src/middleware.ts; no middleware change).
//
// GET  → 200 PublicInterestPage (open, via v_comms_interest_pages_public)
//        410 { state: "closed", title, closedMessage } (contract §9.1: nothing else)
//        404 not yet open, or unknown
// POST InterestSubmitRequest [?src=<tag>] → sign up. Sends NO email.

type Ctx = { params: Promise<{ slug: string }> };

const NOT_AVAILABLE = { error: "not_found", message: "This sign-up page isn't available." };
const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(_request: Request, { params }: Ctx) {
  const slug = (await params).slug.trim().toLowerCase();
  const store = supabaseInterestStore(createAdminClient());
  const open = await store.getOpenPublicPage(slug);
  if (open) return NextResponse.json(open, { headers: NO_STORE });
  // Not in the open-only view: read with the service role to tell closed
  // (title + closed message) from not-yet-open / unknown (not available).
  const page = await store.getPageBySlug(slug);
  if (page && pageState(page, Date.now()) === "closed") {
    return NextResponse.json(closedView(page), { status: 410, headers: NO_STORE });
  }
  return NextResponse.json(NOT_AVAILABLE, { status: 404, headers: NO_STORE });
}

export async function POST(request: Request, { params }: Ctx) {
  // Preview shares the prod DB: refuse before reading the body or the database.
  const preview = interestPreviewWriteRefusal(PREVIEW_PUBLIC_MESSAGE);
  if (preview) return preview;
  const { slug } = await params;
  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return NextResponse.json<InterestSubmitResponse>(
      { ok: false, error: "invalid", message: "Invalid request." },
      { status: 400 }
    );
  }
  const admin = createAdminClient();
  const result = await submitInterest(
    slug,
    body,
    {
      ip: clientIp(request),
      userAgent: request.headers.get("user-agent"),
      src: new URL(request.url).searchParams.get(INTEREST_SRC_PARAM),
    },
    {
      store: supabaseInterestStore(admin),
      contacts: supabaseInterestContactOps(admin),
      limiter: getRateLimiter(),
    }
  );
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if (!result.body.ok && result.body.retryAfter) headers["Retry-After"] = String(result.body.retryAfter);
  return NextResponse.json(result.body, { status: result.status, headers });
}
