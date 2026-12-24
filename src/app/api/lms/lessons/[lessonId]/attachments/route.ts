import { NextResponse } from "next/server";
import {
  isUuid,
  lookupLessonCourse,
  requireActiveWaveBUser,
  resolveCourseAccess,
} from "@/lib/lms-wave-b/auth";
import {
  createLessonAttachment,
  listLessonAttachments,
  reorderSiblings,
} from "@/lib/lms-wave-b/modules";
import {
  parseJsonBody,
  waveBAdminClient,
  waveBErrorResponse,
  waveBResultToResponse,
} from "@/app/api/lms/_lib/wave-b-server";

type RouteContext = { params: Promise<{ lessonId: string }> };

export async function GET(request: Request, context: RouteContext) {
  void request;
  const { lessonId } = await context.params;
  if (!isUuid(lessonId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid lessonId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const lessonLookup = await lookupLessonCourse(admin, lessonId);
  if (lessonLookup.status === "error") return waveBErrorResponse(lessonLookup.error, "lesson attachments");
  if (lessonLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Lesson not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, lessonLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "lesson attachments");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  const { access } = accessRes;
  if (!access.canViewStaff && !(access.isEnrolledStudent && access.coursePublished)) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized for this lesson" }, { status: 403 });
  }

  const result = await listLessonAttachments(auth.supabase, lessonId);
  return waveBResultToResponse(result, "lesson attachments");
}

export async function POST(request: Request, context: RouteContext) {
  const { lessonId } = await context.params;
  if (!isUuid(lessonId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid lessonId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const lessonLookup = await lookupLessonCourse(admin, lessonId);
  if (lessonLookup.status === "error") return waveBErrorResponse(lessonLookup.error, "attachment creation");
  if (lessonLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Lesson not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, lessonLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "attachment creation");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  if (!accessRes.access.canManage) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized to manage attachments" }, { status: 403 });
  }

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const result = await createLessonAttachment(
    auth.supabase,
    lessonId,
    lessonLookup.courseId,
    parsed.body
  );
  return waveBResultToResponse(result, "attachment creation", 201);
}

export async function PUT(request: Request, context: RouteContext) {
  const { lessonId } = await context.params;
  if (!isUuid(lessonId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid lessonId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const lessonLookup = await lookupLessonCourse(admin, lessonId);
  if (lessonLookup.status === "error") return waveBErrorResponse(lessonLookup.error, "attachment reorder");
  if (lessonLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Lesson not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, lessonLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "attachment reorder");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  if (!accessRes.access.canManage) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized to reorder attachments" }, { status: 403 });
  }

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const result = await reorderSiblings(
    auth.supabase,
    "lms_lesson_attachments",
    "lesson_id",
    lessonId,
    parsed.body.ids
  );
  return waveBResultToResponse(result, "attachment reorder");
}
