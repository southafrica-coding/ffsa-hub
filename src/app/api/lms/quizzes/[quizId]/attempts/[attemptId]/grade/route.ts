import { NextResponse } from "next/server";
import {
  isUuid,
  lookupQuizCourse,
  requireActiveWaveBUser,
  resolveCourseAccess,
} from "@/lib/lms-wave-b/auth";
import { gradeQuizAttempt } from "@/lib/lms-wave-b/quizzes";
import {
  parseJsonBody,
  waveBAdminClient,
  waveBErrorResponse,
  waveBResultToResponse,
} from "@/app/api/lms/_lib/wave-b-server";

type RouteContext = { params: Promise<{ quizId: string; attemptId: string }> };

export async function POST(request: Request, context: RouteContext) {
  const { quizId, attemptId } = await context.params;
  if (!isUuid(quizId) || !isUuid(attemptId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid ID" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const quizLookup = await lookupQuizCourse(admin, quizId);
  if (quizLookup.status === "error") return waveBErrorResponse(quizLookup.error, "quiz grading");
  if (quizLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Quiz not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, quizLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "quiz grading");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  if (!accessRes.access.canGrade) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized to grade this quiz" }, { status: 403 });
  }

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const result = await gradeQuizAttempt(auth.supabase, {
    quizId,
    attemptId,
    graderUserId: auth.userId,
    isAdmin: accessRes.access.isAdmin,
    body: parsed.body,
    // Service role is used only to record a grade on a blank (unanswered) question.
    adminClient: admin,
  });
  return waveBResultToResponse(result, "quiz grading");
}
