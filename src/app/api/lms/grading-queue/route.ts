import { NextRequest, NextResponse } from "next/server";
import { authorizeLmsGrader, canGradeProgram, isUuid } from "@/lib/lms/auth";
import { DEFAULT_OVERDUE_GRADE_HOURS, loadGradingQueue } from "@/lib/lms/grading-queue";
import {
  GRADING_QUEUE_FILTER_STATUSES,
  type GradingQueueFilterStatus,
} from "@/lib/lms/types";
import { lmsAdminClient, lmsServerError, studentEmailLookup } from "../_lib/server";

export async function GET(request: NextRequest) {
  const auth = await authorizeLmsGrader();
  if ("response" in auth) return auth.response;

  const { searchParams } = new URL(request.url);
  // Accept both programId and schoolId as aliases
  const programId = searchParams.get("programId") ?? searchParams.get("schoolId");
  const courseId = searchParams.get("courseId");
  const rawStatus = searchParams.get("status") ?? "ungraded";
  const rawOverdueHours = searchParams.get("overdueHours");

  if (programId !== null && !isUuid(programId)) {
    return NextResponse.json({ error: "Invalid programId/schoolId" }, { status: 400 });
  }
  if (courseId !== null && !isUuid(courseId)) {
    return NextResponse.json({ error: "Invalid courseId" }, { status: 400 });
  }
  if (!(GRADING_QUEUE_FILTER_STATUSES as readonly string[]).includes(rawStatus)) {
    return NextResponse.json(
      {
        error: `Invalid status. Expected one of: ${GRADING_QUEUE_FILTER_STATUSES.join(", ")}`,
      },
      { status: 400 }
    );
  }

  let overdueHours = DEFAULT_OVERDUE_GRADE_HOURS;
  if (rawOverdueHours !== null) {
    const parsed = Number(rawOverdueHours);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 720) {
      return NextResponse.json(
        { error: "overdueHours must be a positive number up to 720" },
        { status: 400 }
      );
    }
    overdueHours = parsed;
  }

  if (programId && !canGradeProgram(auth.access.scope, programId)) {
    return NextResponse.json({ error: "Not authorized for this school" }, { status: 403 });
  }

  // Caller is authorized. The roster RPC runs as the caller; the admin client
  // only fills in emails for students that RPC returned.
  const { data, error } = await loadGradingQueue(
    auth.supabase,
    {
      scope: auth.access.scope,
      programId,
      courseId,
      status: rawStatus as GradingQueueFilterStatus,
      overdueHours,
    },
    { emails: studentEmailLookup(lmsAdminClient()) }
  );

  if (error || !data) return lmsServerError(error, "the grading queue");

  return NextResponse.json(data);
}
