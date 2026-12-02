import { handleSundayFeedbackCron } from "@/lib/missio/sunday-feedback/server/cron";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// GET /api/cron/missio-sunday-feedback-remind — Monday 18:00 SAST (16:00 UTC) — schedule "0 16 * * 1".
//
// Scheduled in vercel.json (path above, UTC schedule above). CRON_SECRET bearer auth. A no-op unless
// MISSIO_SUNDAY_FEEDBACK_ENABLED and PCO_SUNDAYS_ENABLED are both the exact string "true"; it
// sends a fresh link to every lead who hasn't replied. Safe to re-run: nobody is messaged twice.

export async function GET(request: Request) {
  return handleSundayFeedbackCron(request, "remind");
}
