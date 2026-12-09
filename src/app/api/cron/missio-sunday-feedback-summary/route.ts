import { handleSundayFeedbackCron } from "@/lib/missio/sunday-feedback/server/cron";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// GET /api/cron/missio-sunday-feedback-summary — Tuesday 08:00 SAST (06:00 UTC) — schedule "0 6 * * 2".
//
// Scheduled in vercel.json (path above, UTC schedule above). CRON_SECRET bearer auth. A no-op unless
// MISSIO_SUNDAY_FEEDBACK_ENABLED and PCO_SUNDAYS_ENABLED are both the exact string "true"; it
// marks the pastors' summary ready (counts only; pastors read it at /api/missio/sundays/feedback-summary). Sends nothing. Safe to re-run: nobody is messaged twice.

export async function GET(request: Request) {
  return handleSundayFeedbackCron(request, "summary");
}
