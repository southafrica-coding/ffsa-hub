import { NextResponse } from "next/server";
import {
  isUuid,
  lookupQuizCourse,
  requireActiveWaveBUser,
  resolveCourseAccess,
} from "@/lib/lms-wave-b/auth";
import { listQuizAttempts, startQuizAttempt } from "@/lib/lms-wave-b/quizzes";
import {
  waveBAdminClient,
  waveBErrorResponse,
  waveBResultToResponse,
  waveBStudentLookup,
} from "@/app/api/lms/_lib/wave-b-server";

type RouteContext = { params: Promise<{ quizId: string }> };

export async function GET(request: Request, context: RouteContext) {
  const { quizId } = await context.params;
  if (!isUuid(quizId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid quizId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const quizLookup = await lookupQuizCourse(admin, quizId);
  if (quizLookup.status === "error") return waveBErrorResponse(quizLookup.error, "quiz attempts");
  if (quizLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Quiz not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, quizLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "quiz attempts");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }

  const { access } = accessRes;
  if (!access.canViewStaff && !(access.isEnrolledStudent && access.coursePublished)) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized for this quiz" }, { status: 403 });
  }

  const url = new URL(request.url);
  const statusFilter = url.searchParams.get("status");
  const needsGrading = url.searchParams.get("needsGrading") === "true";

  const result = await listQuizAttempts(auth.supabase, quizId, {
    isStaff: access.canViewStaff,
    studentUserId: auth.userId,
    statusFilter,
    needsGrading,
    studentLookup: access.canViewStaff ? waveBStudentLookup(admin) : undefined,
  });
  return waveBResultToResponse(result, "quiz attempts");
}

export async function POST(request: Request, context: RouteContext) {
  void request;
  const { quizId } = await context.params;
  if (!isUuid(quizId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid quizId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const quizLookup = await lookupQuizCourse(admin, quizId);
  if (quizLookup.status === "error") return waveBErrorResponse(quizLookup.error, "quiz attempt start");
  if (quizLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Quiz not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, quizLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "quiz attempt start");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }

  const { access } = accessRes;
  if (!access.isEnrolledStudent || !access.enrollmentId || !access.coursePublished) {
    return NextResponse.json(
      { error: "forbidden", message: "Active course enrollment is required to start a quiz attempt" },
      { status: 403 }
    );
  }

  const result = await startQuizAttempt(auth.supabase, {
    quizId,
    enrollmentId: access.enrollmentId,
    studentUserId: auth.userId,
  });
  return waveBResultToResponse(result, "quiz attempt start", 201);
}
