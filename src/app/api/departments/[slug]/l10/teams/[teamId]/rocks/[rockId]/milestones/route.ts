import { createRockMilestone, listRockMilestones } from "../../../../../_lib/v2-handlers";

// /api/departments/[slug]/l10/teams/[teamId]/rocks/[rockId]/milestones
// GET one rock's milestones with completion. POST creates one ({ title, due_on?, done?, sort_order? }).

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string; teamId: string; rockId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { slug, teamId, rockId } = await params;
  return listRockMilestones(slug, teamId, rockId);
}

export async function POST(request: Request, { params }: Params) {
  const { slug, teamId, rockId } = await params;
  return createRockMilestone(request, slug, teamId, rockId);
}
