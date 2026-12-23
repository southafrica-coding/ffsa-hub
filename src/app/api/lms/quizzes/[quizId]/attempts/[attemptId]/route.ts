import { NextResponse } from "next/server";
import {
  isUuid,
  lookupQuizCourse,
  requireActiveWaveBUser,
  resolveCourseAccess,
} from "@/lib/lms-wave-b/auth";
import { getQuizAttemptDetail } from "@/lib/lms-wave-b/quizzes";
import {
  waveBAdminClient,
  waveBErrorResponse,
  waveBResultToResponse,
  waveBStudentLookup,
} from "@/app/api/lms/_lib/wave-b-server";

type RouteContext = { params: Promise<{ quizId: string; attemptId: string }> };

export async function GET(request: Request, context: RouteContext) {
  void request;
  const { quizId, attemptId } = await context.params;
  if (!isUuid(quizId) || !isUuid(attemptId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid ID" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const quizLookup = await lookupQuizCourse(admin, quizId);
  if (quizLookup.status === "error") return waveBErrorResponse(quizLookup.error, "quiz attempt");
  if (quizLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Quiz not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, quizLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "quiz attempt");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }

  const { access } = accessRes;
  if (!access.canViewStaff && !access.isEnrolledStudent) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized for this attempt" }, { status: 403 });
  }

  const result = await getQuizAttemptDetail(auth.supabase, quizId, attemptId, {
    isStaff: access.canViewStaff,
    studentUserId: auth.userId,
    studentLookup: access.canViewStaff ? waveBStudentLookup(admin) : undefined,
  });
  return waveBResultToResponse(result, "quiz attempt");
}
