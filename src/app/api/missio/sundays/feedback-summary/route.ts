import { NextResponse } from "next/server";
import { accountIsActive } from "@/lib/auth/grant-scope";
import { MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";
import { sundayFeedbackActive } from "@/lib/missio/sunday-feedback/flags";
import { liveSummaryDeps } from "@/lib/missio/sunday-feedback/server/live";
import { loadSundayFeedbackSummary } from "@/lib/missio/sunday-feedback/server/summary-load";

// GET /api/missio/sundays/feedback-summary[?date=YYYY-MM-DD]
//
// The Wednesday pastors' summary: per team, every submitted note and everyone
// still missing, with lead names read live from Planning Center (not stored).
// Active Missio pastors only. The date defaults to the Sunday this week's
// feedback is about and must be a Sunday. Reads 472 with the service role
// after the pastor check (both tables are FORCE RLS).

export const dynamic = "force-dynamic";

const PASTOR_ONLY = ["pastor"] as const;
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  // Off: 404 before any auth or database call.
  if (!sundayFeedbackActive()) {
    return NextResponse.json({ error: "Not found", code: "off" }, { status: 404, headers: noStore });
  }
  const access = await requireOrgRole(MISSIO_SLUG, PASTOR_ONLY);
  if ("response" in access) return access.response;
  if (!(await accountIsActive(access.supabase, access.user.id))) {
    return NextResponse.json({ error: "Not authorized", code: "forbidden" }, { status: 403, headers: noStore });
  }
  const date = new URL(request.url).searchParams.get("date");
  try {
    const result = await loadSundayFeedbackSummary(liveSummaryDeps(), { serviceDate: date || null });
    if (result.status === "ok") return NextResponse.json(result.summary, { headers: noStore });
    if (result.status === "invalid_date") {
      return NextResponse.json({ error: "Pick a Sunday (YYYY-MM-DD).", code: "invalid_input" }, { status: 400, headers: noStore });
    }
    return NextResponse.json({ error: "Not found", code: result.status }, { status: 404, headers: noStore });
  } catch (error) {
    console.error("[missio-sunday-feedback] summary failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "Something went wrong.", code: "server_error" }, { status: 500, headers: noStore });
  }
}
