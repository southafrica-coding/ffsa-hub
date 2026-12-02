import { NextResponse } from "next/server";
import { accountIsActive } from "@/lib/auth/grant-scope";
import { MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";
import { sundayFeedbackSummaryActive } from "@/lib/missio/sunday-feedback/flags";
import { loadFeedbackEntries } from "@/lib/missio/sunday-feedback/server/entries-load";
import { liveSummaryDeps } from "@/lib/missio/sunday-feedback/server/live";
import { SUNDAY_FEEDBACK_DEBRIEF_ROLES, canSeeSundayFeedbackDebrief } from "@/lib/missio/sunday-feedback/roles";

// GET /api/missio/sundays/feedback-entries[?sunday=YYYY-MM-DD | ?from=YYYY-MM-DD&to=YYYY-MM-DD]
//
// Sunday team feedback for the Volunteers "Team feedback" tab: invite notes
// (WhatsApp personal links) and open-link notes, merged and grouped by Sunday
// then team (all nine teams for every Sunday, with answered, lastRemindedAt and
// nextAllowedAt). No query = the Sunday this week's feedback is about (most recent Sunday strictly before today, SAST). A
// range is at most 91 days. Who: active Missio pastors and org admins (the same
// pair as 472 RLS, the debrief and the summary). After that check it reads with
// the service role (472 is FORCE RLS).
//   200 { range, sundays: [...], namesPartial }
//   400 { error, code: "invalid_input" }
//   401 / 403 from requireOrgRole, or { code: "forbidden" }
//   404 (empty body, no code) when neither the WhatsApp feedback nor the open link is on
//   404 { code: "no_org" }
//   500 { code: "server_error" }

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
  const params = new URL(request.url).searchParams;
  try {
    const result = await loadFeedbackEntries(liveSummaryDeps(), {
      sunday: params.get("sunday"),
      from: params.get("from"),
      to: params.get("to"),
    });
    if (result.status === "ok") return NextResponse.json(result.result, { headers: noStore });
    if (result.status === "invalid_input") {
      return NextResponse.json(
        { error: "Pick a Sunday, or a from and to date up to 91 days apart (YYYY-MM-DD).", code: "invalid_input" },
        { status: 400, headers: noStore },
      );
    }
    if (result.status === "off") return new NextResponse(null, { status: 404, headers: noStore });
    return NextResponse.json({ error: "Not found", code: result.status }, { status: 404, headers: noStore });
  } catch (error) {
    console.error("[missio-sunday-feedback] entries failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "Something went wrong.", code: "server_error" }, { status: 500, headers: noStore });
  }
}
