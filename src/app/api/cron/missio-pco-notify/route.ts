// GET /api/cron/missio-pco-notify — the Missio scheduling request's
// 5-minute reconcile (pco-notify/reconcile.ts). CRON_SECRET bearer.
// Not in vercel.json yet: it is added when PCO_WA_NOTIFY_ENABLED is turned
// on. While the flag is off it answers {status:"disabled"} and reads nothing.

import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/cron-auth";
import { PCO_WA_NOTIFY_ENABLED } from "@/lib/missio/pco-notify/flags";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!PCO_WA_NOTIFY_ENABLED) return NextResponse.json({ status: "disabled" });
  const [{ liveNotifyDeps, liveServiceTypeId }, { runNotifyCycle }] = await Promise.all([
    import("@/lib/missio/pco-notify/live"),
    import("@/lib/missio/pco-notify/reconcile"),
  ]);
  try {
    const result = await runNotifyCycle(liveNotifyDeps(), { serviceTypeId: await liveServiceTypeId() });
    return NextResponse.json(result);
  } catch (error) {
    console.error("[missio-pco-notify] cycle failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ status: "failed" }, { status: 500 });
  }
}
