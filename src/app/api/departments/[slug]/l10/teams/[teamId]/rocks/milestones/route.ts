import { listTeamRocksWithMilestones } from "../../../../_lib/v2-handlers";

// GET /api/departments/[slug]/l10/teams/[teamId]/rocks/milestones
// This quarter's team rocks, each with its milestones and completion.
// ?quarter=YYYY-Qn, or ?quarter=all for every quarter.

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string; teamId: string }> }) {
  const { slug, teamId } = await params;
  return listTeamRocksWithMilestones(request, slug, teamId);
}
