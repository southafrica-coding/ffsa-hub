import { NextResponse } from "next/server";
import {
  isUuid,
  lookupQuizCourse,
  requireActiveWaveBUser,
  resolveCourseAccess,
} from "@/lib/lms-wave-b/auth";
import { reorderSiblings } from "@/lib/lms-wave-b/modules";
import { createQuizQuestion, getQuizWithQuestions } from "@/lib/lms-wave-b/quizzes";
import {
  parseJsonBody,
  waveBAdminClient,
  waveBErrorResponse,
  waveBResultToResponse,
} from "@/app/api/lms/_lib/wave-b-server";

type RouteContext = { params: Promise<{ quizId: string }> };

export async function GET(request: Request, context: RouteContext) {
  void request;
  const { quizId } = await context.params;
  if (!isUuid(quizId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid quizId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const quizLookup = await lookupQuizCourse(admin, quizId);
  if (quizLookup.status === "error") return waveBErrorResponse(quizLookup.error, "quiz questions");
  if (quizLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Quiz not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, quizLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "quiz questions");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }

  const { access } = accessRes;
  if (!access.canViewStaff && !(access.isEnrolledStudent && access.coursePublished)) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized for this quiz" }, { status: 403 });
  }

  const res = await getQuizWithQuestions(auth.supabase, quizId, {
    includeAnswerKeys: access.canGrade,
  });
  if (res.status !== "ok") return waveBResultToResponse(res, "quiz questions");
  return NextResponse.json({ quizId, questions: res.data.questions });
}

export async function POST(request: Request, context: RouteContext) {
  const { quizId } = await context.params;
  if (!isUuid(quizId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid quizId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const quizLookup = await lookupQuizCourse(admin, quizId);
  if (quizLookup.status === "error") return waveBErrorResponse(quizLookup.error, "question creation");
  if (quizLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Quiz not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, quizLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "question creation");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  if (!accessRes.access.canManage) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized to manage quiz questions" }, { status: 403 });
  }

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const result = await createQuizQuestion(auth.supabase, quizId, parsed.body);
  return waveBResultToResponse(result, "question creation", 201);
}

export async function PUT(request: Request, context: RouteContext) {
  const { quizId } = await context.params;
  if (!isUuid(quizId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid quizId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const quizLookup = await lookupQuizCourse(admin, quizId);
  if (quizLookup.status === "error") return waveBErrorResponse(quizLookup.error, "question reorder");
  if (quizLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Quiz not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, quizLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "question reorder");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  if (!accessRes.access.canManage) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized to reorder questions" }, { status: 403 });
  }

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const result = await reorderSiblings(
    auth.supabase,
    "lms_quiz_questions",
    "quiz_id",
    quizId,
    parsed.body.ids
  );
  return waveBResultToResponse(result, "question reorder");
}
