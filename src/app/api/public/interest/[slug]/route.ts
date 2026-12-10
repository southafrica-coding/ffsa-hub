import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp, getRateLimiter } from "@/lib/rate-limit";
import { supabaseInterestContactOps, supabaseInterestStore } from "@/lib/interest/data";
import { submitInterest, toPublicPage } from "@/lib/interest/submit";
import { INTEREST_SRC_PARAM, type InterestSubmitResponse } from "@/lib/interest/contracts";

// /api/public/interest/:slug — public, no login (/api/public is already
// public in src/middleware.ts; no middleware change).
//
// GET  → PublicInterestPage (drafts 404; closed pages show state "closed").
// POST InterestSubmitRequest [?src=<tag>] → sign up. Sends NO email.

type Ctx = { params: Promise<{ slug: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  const { slug } = await params;
  const page = await supabaseInterestStore(createAdminClient()).getPageBySlug(slug.trim().toLowerCase());
  if (!page || page.status === "draft") {
    return NextResponse.json({ error: "not_found", message: "This sign-up page isn't available." }, { status: 404 });
  }
  return NextResponse.json(toPublicPage(page, Date.now()), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request, { params }: Ctx) {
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
