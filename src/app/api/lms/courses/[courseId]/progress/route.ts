import { NextResponse } from "next/server";
import { isUuid, requireActiveWaveBUser, resolveCourseAccess } from "@/lib/lms-wave-b/auth";
import { loadCourseProgress, upsertLessonProgress } from "@/lib/lms-wave-b/progress";
import {
  parseJsonBody,
  waveBAdminClient,
  waveBErrorResponse,
  waveBResultToResponse,
  waveBStudentLookup,
} from "@/app/api/lms/_lib/wave-b-server";

type RouteContext = { params: Promise<{ courseId: string }> };

export async function GET(request: Request, context: RouteContext) {
  void request;
  const { courseId } = await context.params;
  if (!isUuid(courseId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid courseId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "course progress");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }

  const { access } = accessRes;
  if (!access.canViewStaff && !(access.isEnrolledStudent && access.coursePublished)) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized for this course" }, { status: 403 });
  }

  const result = await loadCourseProgress(auth.supabase, courseId, {
    isStaff: access.canViewStaff,
    enrollmentId: access.enrollmentId,
    studentLookup: access.canViewStaff ? waveBStudentLookup(admin) : undefined,
  });
  return waveBResultToResponse(result, "course progress");
}

export async function PUT(request: Request, context: RouteContext) {
  const { courseId } = await context.params;
  if (!isUuid(courseId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid courseId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "lesson progress update");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }

  const { access } = accessRes;
  if (!access.isEnrolledStudent || !access.enrollmentId || !access.coursePublished) {
    return NextResponse.json(
      { error: "forbidden", message: "Active course enrollment is required to record lesson progress" },
      { status: 403 }
    );
  }

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const result = await upsertLessonProgress(auth.supabase, {
    courseId,
    enrollmentId: access.enrollmentId,
    studentUserId: auth.userId,
    body: parsed.body,
  });
  return waveBResultToResponse(result, "lesson progress update");
}
