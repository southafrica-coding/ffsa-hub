import { deleteRockMilestone, updateRockMilestone } from "../../../../../../_lib/v2-handlers";

// /api/departments/[slug]/l10/teams/[teamId]/rocks/[rockId]/milestones/[milestoneId]
// PATCH edits ({ title?, due_on?, done?, sort_order? }; done toggles completion). DELETE removes it.

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string; teamId: string; rockId: string; milestoneId: string }> };

export async function PATCH(request: Request, { params }: Params) {
  const { slug, teamId, rockId, milestoneId } = await params;
  return updateRockMilestone(request, slug, teamId, rockId, milestoneId);
}

export async function DELETE(_request: Request, { params }: Params) {
  const { slug, teamId, rockId, milestoneId } = await params;
  return deleteRockMilestone(slug, teamId, rockId, milestoneId);
}
