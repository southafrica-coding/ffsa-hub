import { NextRequest, NextResponse } from "next/server";
import { authorizeLmsGrader } from "@/lib/lms/auth";
import { runDueDateReminders } from "@/lib/lms/notifications";
import { previewWriteRefusal } from "@/lib/preview-writes";
import { lmsAdminClient } from "../../_lib/server";

// Manual trigger for LMS due-date reminders (signed-in, unscoped graders).
// Vercel Cron uses GET /api/cron/lms-due-reminders instead: middleware only
// lets CRON_SECRET bearer calls through under /api/cron.
//
// dryRun defaults to true. A non-dry run writes notification rows (and may
// send Slack/email), so it is refused on preview deployments, which share
// the production database.

async function handle(request: NextRequest, body: { windowHours?: unknown; dryRun?: unknown }) {
  const auth = await authorizeLmsGrader();
  if ("response" in auth) return auth.response;
  if (auth.access.scope !== "all") {
    return NextResponse.json(
      { error: "Only unscoped Training staff or admins may trigger due-date reminders" },
      { status: 403 }
    );
  }

  let windowHours = 24;
  if (body.windowHours !== undefined) {
    const parsed = Number(body.windowHours);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 168) {
      return NextResponse.json({ error: "windowHours must be between 1 and 168" }, { status: 400 });
    }
    windowHours = parsed;
  }

  const dryRun = body.dryRun === false ? false : true;
  if (!dryRun) {
    const refusal = previewWriteRefusal();
    if (refusal) return NextResponse.json(refusal.body, { status: refusal.status });
  }

  const summary = await runDueDateReminders({ windowHours }, { admin: lmsAdminClient(), dryRun });
  return NextResponse.json(summary);
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { windowHours?: unknown; dryRun?: unknown };
  return handle(request, body ?? {});
}
