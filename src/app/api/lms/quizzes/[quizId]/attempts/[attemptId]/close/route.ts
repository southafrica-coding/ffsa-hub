import { NextResponse } from "next/server";
import {
  isUuid,
  lookupQuizCourse,
  requireActiveWaveBUser,
  resolveCourseAccess,
} from "@/lib/lms-wave-b/auth";
import {
  closeExpiredQuizAttempt,
  type CloseExpiredAttemptAction,
} from "@/lib/lms-wave-b/quizzes";
import {
  waveBAdminClient,
  waveBErrorResponse,
  waveBResultToResponse,
} from "@/app/api/lms/_lib/wave-b-server";

type RouteContext = { params: Promise<{ quizId: string; attemptId: string }> };

/**
 * POST /api/lms/quizzes/[quizId]/attempts/[attemptId]/close
 * Instructor/staff closes or resets an expired in-progress timed attempt.
 * Body (required JSON): { "action": "reset" | "submit" }. Missing body or action returns 400.
 */
export async function POST(request: Request, context: RouteContext) {
  const { quizId, attemptId } = await context.params;
  if (!isUuid(quizId) || !isUuid(attemptId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid ID" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const quizLookup = await lookupQuizCourse(admin, quizId);
  if (quizLookup.status === "error") return waveBErrorResponse(quizLookup.error, "quiz attempt close");
  if (quizLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Quiz not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, quizLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "quiz attempt close");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  if (!accessRes.access.canGrade) {
    return NextResponse.json(
      { error: "forbidden", message: "Not authorized to close or reset attempts for this quiz" },
      { status: 403 }
    );
  }

  // PR #921 N1: action is required. Never default a missing body or {} to
  // the destructive "reset" (which deletes the attempt and its answers).
  const missingAction = () =>
    NextResponse.json(
      {
        error: "bad_request",
        message: 'action is required: send { "action": "submit" } to close the attempt for grading, or { "action": "reset" } to delete it.',
      },
      { status: 400 }
    );
  const text = await request.text();
  if (text.trim().length === 0) return missingAction();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: "bad_request", message: "Invalid JSON body" }, { status: 400 });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return NextResponse.json(
      { error: "bad_request", message: "Request body must be a JSON object" },
      { status: 400 }
    );
  }
  const rawAction = (parsed as Record<string, unknown>).action;
  if (rawAction === undefined || rawAction === null) return missingAction();
  if (rawAction !== "reset" && rawAction !== "submit") {
    return NextResponse.json(
      { error: "bad_request", message: 'action must be "reset" or "submit"' },
      { status: 400 }
    );
  }
  const action: CloseExpiredAttemptAction = rawAction;

  const result = await closeExpiredQuizAttempt(auth.supabase, admin, {
    quizId,
    attemptId,
    actorUserId: auth.userId,
    isAdmin: accessRes.access.isAdmin,
    action,
  });
  return waveBResultToResponse(result, "quiz attempt close");
}
