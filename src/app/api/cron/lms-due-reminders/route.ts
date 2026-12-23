import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { cronAuthorized } from "@/lib/cron-auth";
import { previewWriteRefusal } from "@/lib/preview-writes";
import { runDueDateReminders } from "@/lib/lms/notifications";

export const maxDuration = 60;

// GET /api/cron/lms-due-reminders — Vercel cron (GET with
// Authorization: Bearer <CRON_SECRET>). Lives under /api/cron because
// middleware only lets cron bearer calls through on /api/cron/*.
//
// Sends one in-app reminder (plus Slack/email only when configured) per
// student per assignment that is due within the window and not yet
// submitted. Idempotent: dedupe reads earlier lms_due_soon rows with the
// service role. No schedule is registered in vercel.json by this change.
//
// ?windowHours=1..168 (default 24), ?dryRun=1 to evaluate without writing.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export async function GET(request: Request) {
  if (!cronAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const refusal = previewWriteRefusal();
  if (refusal) return NextResponse.json(refusal.body, { status: refusal.status });

  const { searchParams } = new URL(request.url);
  let windowHours = 24;
  const rawWindow = searchParams.get("windowHours");
  if (rawWindow !== null) {
    const parsed = Number(rawWindow);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 168) {
      return NextResponse.json({ error: "windowHours must be between 1 and 168" }, { status: 400 });
    }
    windowHours = parsed;
  }
  const dryRun = searchParams.get("dryRun") === "1";

  const admin: Client = createAdminClient();
  const summary = await runDueDateReminders({ windowHours }, { admin, dryRun });
  return NextResponse.json(summary);
}
