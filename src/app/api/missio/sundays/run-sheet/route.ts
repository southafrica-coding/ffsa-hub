import { NextResponse } from "next/server";
import { isIsoDate } from "@/lib/missio/calendar/dates";
import { loadMissioSundayRunSheet } from "@/lib/missio/serve-join/pco-plan-items";

// GET /api/missio/sundays/run-sheet?serviceDate=YYYY-MM-DD
//
// Active Missio Sundays roles (pastor, coach, house_church_leader, team_leader)
// via requireOrgRole inside the loader — the same gate as the /missio/sundays
// page. Signed-out 401, other roles 403. Read-only; never cached.

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const serviceDate = new URL(request.url).searchParams.get("serviceDate");
  if (serviceDate && !isIsoDate(serviceDate)) {
    return NextResponse.json(
      { status: "no_upcoming_plan", serviceTypeId: null, runSheet: null, fetchedAt: null },
      { status: 200, headers: { "Cache-Control": "private, no-store" } }
    );
  }
  const out = await loadMissioSundayRunSheet({ serviceDate });
  if ("response" in out) return out.response;
  return NextResponse.json(out.result, { status: 200, headers: { "Cache-Control": "private, no-store" } });
}
