import { NextResponse } from "next/server";
import {
  isUuid,
  lookupQuizCourse,
  requireActiveWaveBUser,
  resolveCourseAccess,
} from "@/lib/lms-wave-b/auth";
import { submitQuizAttempt } from "@/lib/lms-wave-b/quizzes";
import {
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
  if (quizLookup.status === "error") return waveBErrorResponse(quizLookup.error, "quiz submission");
  if (quizLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Quiz not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, quizLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "quiz submission");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  if (!accessRes.access.isEnrolledStudent) {
    return NextResponse.json({ error: "forbidden", message: "Active enrollment required" }, { status: 403 });
  }

  // Body is optional (may include final answers batch)
  let rawAnswers: unknown = undefined;
  const text = await request.text();
  if (text.trim().length > 0) {
    try {
      const parsed = JSON.parse(text) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        rawAnswers = parsed.answers;
      } else {
        return NextResponse.json(
          { error: "bad_request", message: "Request body must be a JSON object" },
          { status: 400 }
        );
      }
    } catch {
      return NextResponse.json({ error: "bad_request", message: "Invalid JSON body" }, { status: 400 });
    }
  }

  const result = await submitQuizAttempt(auth.supabase, {
    quizId,
    attemptId,
    studentUserId: auth.userId,
    rawAnswers,
  });
  return waveBResultToResponse(result, "quiz submission");
}
