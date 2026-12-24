import { createMeetingCascadingMessages, listMeetingCascadingMessages } from "../../../../../_lib/v2-handlers";

// /api/departments/[slug]/l10/teams/[teamId]/meetings/[meetingId]/cascading-messages
// GET the cascading messages recorded in this meeting.
// POST records one ({ target_department_id, message }) or several ({ messages: [...] }),
// during the meeting or after it has ended (Conclude). target_department_id null = base-wide.

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ slug: string; teamId: string; meetingId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { slug, teamId, meetingId } = await params;
  return listMeetingCascadingMessages(slug, teamId, meetingId);
}

export async function POST(request: Request, { params }: Params) {
  const { slug, teamId, meetingId } = await params;
  return createMeetingCascadingMessages(request, slug, teamId, meetingId);
}
