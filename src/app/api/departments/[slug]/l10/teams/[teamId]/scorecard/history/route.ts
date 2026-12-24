import { getScorecardHistory } from "../../../../_lib/v2-handlers";

// GET /api/departments/[slug]/l10/teams/[teamId]/scorecard/history
// 13-week rolling scorecard. ?weeks=1..26 (default 13), ?end=YYYY-MM-DD (the
// week holding that date ends the window; default this week), ?all=1 (include retired measurables).

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string; teamId: string }> }) {
  const { slug, teamId } = await params;
  return getScorecardHistory(request, slug, teamId);
}
