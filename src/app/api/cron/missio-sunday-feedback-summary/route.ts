import { handleSundayFeedbackCron } from "@/lib/missio/sunday-feedback/server/cron";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// GET /api/cron/missio-sunday-feedback-summary — Wednesday 08:00 SAST (06:00 UTC) — schedule "0 6 * * 3".
//
// NOT SCHEDULED. Deliberately not in vercel.json: adding
// { "path": "/api/cron/missio-sunday-feedback-summary", "schedule": ... } is a
// go-live step for Jack. CRON_SECRET bearer auth. A no-op unless
// MISSIO_SUNDAY_FEEDBACK_ENABLED and PCO_SUNDAYS_ENABLED are both on; it
// marks the pastors' summary ready (counts only; pastors read it at /api/missio/sundays/feedback-summary). Sends nothing. Safe to re-run: nobody is messaged twice.

export async function GET(request: Request) {
  return handleSundayFeedbackCron(request, "summary");
}
