import { listDepartmentCascadingMessages } from "../_lib/v2-handlers";

// GET /api/departments/[slug]/l10/cascading-messages
// Cascading messages sent to this department, plus base-wide ones, newest first.
// ?limit=1..100 (default 50), ?team_id=<sending team>, ?base_wide=0 to leave out base-wide messages.

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return listDepartmentCascadingMessages(request, slug);
}
