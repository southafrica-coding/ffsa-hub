import { handleSundayFeedbackCron } from "@/lib/missio/sunday-feedback/server/cron";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// GET /api/cron/missio-sunday-feedback-remind — Tuesday 18:00 SAST (16:00 UTC) — schedule "0 16 * * 2".
//
// NOT SCHEDULED. Deliberately not in vercel.json: adding
// { "path": "/api/cron/missio-sunday-feedback-remind", "schedule": ... } is a
// go-live step for Jack. CRON_SECRET bearer auth. A no-op unless
// MISSIO_SUNDAY_FEEDBACK_ENABLED and PCO_SUNDAYS_ENABLED are both on; it
// sends a fresh link to every lead who hasn't replied. Safe to re-run: nobody is messaged twice.

export async function GET(request: Request) {
  return handleSundayFeedbackCron(request, "remind");
}
