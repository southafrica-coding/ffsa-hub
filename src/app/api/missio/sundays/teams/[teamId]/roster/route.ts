import { NextResponse } from "next/server";
import { loadMissioSundayTeamRoster } from "@/lib/missio/serve-join/pco-roster";

// GET /api/missio/sundays/teams/[teamId]/roster?plan=<pcoPlanId>
//
// Active Missio pastors and team leaders only (MISSIO_SUNDAY_ROSTER_ROLES).
// The role and is_active checks run inside loadMissioSundayTeamRoster before any
// Planning Center read. Read-only; carries names and contact details, so the
// response is never cached by the browser or a CDN.

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ teamId: string }> };

export async function GET(request: Request, context: Ctx) {
  const { teamId } = await context.params;
  const planId = new URL(request.url).searchParams.get("plan");
  const result = await loadMissioSundayTeamRoster({ teamId, planId });
  if ("response" in result) return result.response;
  const status = result.roster.status === "not_found" ? 404 : 200;
  return NextResponse.json(result.roster, { status, headers: { "Cache-Control": "private, no-store" } });
}
