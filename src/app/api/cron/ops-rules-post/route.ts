import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendMaintenanceRulesPost } from "@/lib/operations/maintenance-slack";

export const maxDuration = 30;

// GET /api/cron/ops-rules-post — Vercel cron, Mondays 10:00 UTC = 12:00 SAST.
// On the first Monday of the month it posts the maintenance rules in the
// request channel (after the Monday staff meeting and morning meetings).
// Other Mondays it does nothing. Gideon, 30 Nov 2026.
export async function GET(request: Request) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, ...(await sendMaintenanceRulesPost(createAdminClient())) });
  } catch (err) {
    console.error("[cron/ops-rules-post] failed", err);
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : "failed" }, { status: 500 });
  }
}
