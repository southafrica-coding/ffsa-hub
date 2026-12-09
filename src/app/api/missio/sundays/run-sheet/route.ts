import { NextResponse } from "next/server";
import { loadMissioSundayRunSheet } from "@/lib/missio/serve-join/pco-plan-items";

// GET /api/missio/sundays/run-sheet?serviceDate=YYYY-MM-DD
//
// Active Missio Sundays roles (pastor, coach, house_church_leader, team_leader)
// via requireOrgRole inside the loader — the same gate as the /missio/sundays
// page. The role gate runs before serviceDate is parsed or validated, so a
// signed-out caller always gets 401, even with a bad date. Other roles 403.
// Read-only; never cached.

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get("serviceDate");
  const serviceDate = raw?.trim() || undefined;
  const out = await loadMissioSundayRunSheet({ serviceDate });
  if ("response" in out) return out.response;
  return NextResponse.json(out.result, { status: 200, headers: { "Cache-Control": "private, no-store" } });
}
