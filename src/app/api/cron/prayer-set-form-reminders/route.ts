import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { runPrayerSetReminders } from "@/services/prayer-sets-reminders";

export const maxDuration = 60;

// GET /api/cron/prayer-set-form-reminders — daily Vercel cron, 06:00 UTC
// (08:00 SAST, a sensible hour for a nudge).
//
// Reminds eligible people with a linked Hub account who haven't filled in a
// rotation's availability form, at each of its reminder_days_before before
// form_closes_at and on the closing day (email via Resend + Slack DM when
// linked). reminder_sent_at[stage] is stamped only after a success, so a
// failed send retries tomorrow. Sends NOTHING unless
// PRAYER_SET_REMINDERS_ENABLED=1, and only for rotations with gate_enabled.
// Same auth + stamp shape as vehicle-form-reminders.
export async function GET(request: Request) {
  // Vercel Cron sends `Authorization: Bearer <CRON_SECRET>`; refused when CRON_SECRET is unset.
  if (!cronAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await runPrayerSetReminders(createAdminClient());
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
