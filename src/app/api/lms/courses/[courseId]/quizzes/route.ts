import { NextResponse } from "next/server";
import { isUuid, requireActiveWaveBUser, resolveCourseAccess } from "@/lib/lms-wave-b/auth";
import { createCourseQuiz, listCourseQuizzes } from "@/lib/lms-wave-b/quizzes";
import {
  parseJsonBody,
  waveBAdminClient,
  waveBErrorResponse,
  waveBResultToResponse,
} from "@/app/api/lms/_lib/wave-b-server";

type RouteContext = { params: Promise<{ courseId: string }> };

export async function GET(request: Request, context: RouteContext) {
  const { courseId } = await context.params;
  if (!isUuid(courseId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid courseId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "course quizzes");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }

  const { access } = accessRes;
  if (!access.canViewStaff && !(access.isEnrolledStudent && access.coursePublished)) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized for this course" }, { status: 403 });
  }

  const url = new URL(request.url);
  const moduleId = url.searchParams.get("moduleId");
  const lessonId = url.searchParams.get("lessonId");
  const status = url.searchParams.get("status");

  if (moduleId && !isUuid(moduleId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid moduleId" }, { status: 400 });
  }
  if (lessonId && !isUuid(lessonId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid lessonId" }, { status: 400 });
  }

  const result = await listCourseQuizzes(auth.supabase, courseId, {
    isStaff: access.canViewStaff,
    moduleId,
    lessonId,
    status,
  });
  return waveBResultToResponse(result, "course quizzes");
}

export async function POST(request: Request, context: RouteContext) {
  const { courseId } = await context.params;
  if (!isUuid(courseId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid courseId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "quiz creation");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  if (!accessRes.access.canManage) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized to manage quizzes" }, { status: 403 });
  }

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const result = await createCourseQuiz(auth.supabase, courseId, parsed.body);
  return waveBResultToResponse(result, "quiz creation", 201);
}
