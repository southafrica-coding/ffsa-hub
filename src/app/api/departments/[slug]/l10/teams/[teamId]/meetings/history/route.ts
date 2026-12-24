import { getMeetingHistory } from "../../../../_lib/v2-handlers";

// GET /api/departments/[slug]/l10/teams/[teamId]/meetings/history
// Concluded meetings, newest first, each with average rating, To-Do completion,
// issues solved and cascading messages, plus summary stats for the whole history.
// ?limit=1..100 (default 20), ?cursor=<next_cursor> or ?offset=<n>.

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string; teamId: string }> }) {
  const { slug, teamId } = await params;
  return getMeetingHistory(request, slug, teamId);
}
