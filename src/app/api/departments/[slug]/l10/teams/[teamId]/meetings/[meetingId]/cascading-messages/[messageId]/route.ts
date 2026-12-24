import { deleteMeetingCascadingMessage } from "../../../../../../_lib/v2-handlers";

// DELETE /api/departments/[slug]/l10/teams/[teamId]/meetings/[meetingId]/cascading-messages/[messageId]
// The author, or a team leader / overseer.

export const dynamic = "force-dynamic";

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ slug: string; teamId: string; meetingId: string; messageId: string }> }
) {
  const { slug, teamId, meetingId, messageId } = await params;
  return deleteMeetingCascadingMessage(slug, teamId, meetingId, messageId);
}
