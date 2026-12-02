import { NextResponse } from "next/server";
import { accountIsActive } from "@/lib/auth/grant-scope";
import { MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";
import { sundayFeedbackSummaryActive } from "@/lib/missio/sunday-feedback/flags";
import { liveSummaryDeps } from "@/lib/missio/sunday-feedback/server/live";
import { SUNDAY_FEEDBACK_DEBRIEF_ROLES, canSeeSundayFeedbackDebrief } from "@/lib/missio/sunday-feedback/roles";
import { loadSundayFeedbackSummary } from "@/lib/missio/sunday-feedback/server/summary-load";

// GET /api/missio/sundays/feedback-summary[?date=YYYY-MM-DD]
//
// The pastors' summary (ready Tuesday 08:00 SAST): per team, every submitted note and everyone
// still missing, with lead names read live from Planning Center (not stored).
// The date defaults to the Sunday this week's feedback is about and must be a
// Sunday. Who: active Missio pastors and org admins (has_org_role with the
// same pair as 472 RLS and the debrief). After that check it reads 472 with
// the service role (both tables are FORCE RLS). On when the WhatsApp feedback
// is active OR the open link is on; open-link entries come back in `openLink`.

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  // Off: a plain 404 (no body, no code, so it can't be told from a missing route) before any auth or database call.
  if (!sundayFeedbackSummaryActive()) {
    return new NextResponse(null, { status: 404, headers: noStore });
  }
  const access = await requireOrgRole(MISSIO_SLUG, SUNDAY_FEEDBACK_DEBRIEF_ROLES);
  if ("response" in access) return access.response;
  if (!canSeeSundayFeedbackDebrief(access.roles) || !(await accountIsActive(access.supabase, access.user.id))) {
    return NextResponse.json({ error: "Not authorized", code: "forbidden" }, { status: 403, headers: noStore });
  }
  const date = new URL(request.url).searchParams.get("date");
  try {
    const result = await loadSundayFeedbackSummary(liveSummaryDeps(), { serviceDate: date || null });
    if (result.status === "ok") return NextResponse.json(result.summary, { headers: noStore });
    if (result.status === "invalid_date") {
      return NextResponse.json({ error: "Pick a Sunday (YYYY-MM-DD).", code: "invalid_input" }, { status: 400, headers: noStore });
    }
    if (result.status === "off") return new NextResponse(null, { status: 404, headers: noStore });
    return NextResponse.json({ error: "Not found", code: result.status }, { status: 404, headers: noStore });
  } catch (error) {
    console.error("[missio-sunday-feedback] summary failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "Something went wrong.", code: "server_error" }, { status: 500, headers: noStore });
  }
}
