import { NextResponse } from "next/server";
import {
  isUuid,
  lookupQuizCourse,
  requireActiveWaveBUser,
  resolveCourseAccess,
} from "@/lib/lms-wave-b/auth";
import { saveQuizAttemptAnswers } from "@/lib/lms-wave-b/quizzes";
import {
  parseJsonBody,
  waveBAdminClient,
  waveBErrorResponse,
  waveBResultToResponse,
} from "@/app/api/lms/_lib/wave-b-server";

type RouteContext = { params: Promise<{ quizId: string; attemptId: string }> };

export async function PUT(request: Request, context: RouteContext) {
  const { quizId, attemptId } = await context.params;
  if (!isUuid(quizId) || !isUuid(attemptId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid ID" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const quizLookup = await lookupQuizCourse(admin, quizId);
  if (quizLookup.status === "error") return waveBErrorResponse(quizLookup.error, "saving quiz answers");
  if (quizLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Quiz not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, quizLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "saving quiz answers");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  if (!accessRes.access.isEnrolledStudent) {
    return NextResponse.json({ error: "forbidden", message: "Active enrollment required" }, { status: 403 });
  }

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const result = await saveQuizAttemptAnswers(auth.supabase, {
    quizId,
    attemptId,
    studentUserId: auth.userId,
    rawAnswers: parsed.body.answers,
  });
  return waveBResultToResponse(result, "saving quiz answers");
}
