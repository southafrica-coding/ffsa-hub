import { NextResponse } from "next/server";
import {
  isUuid,
  lookupLessonCourse,
  requireActiveWaveBUser,
  resolveCourseAccess,
} from "@/lib/lms-wave-b/auth";
import { deleteLessonAttachment, updateLessonAttachment } from "@/lib/lms-wave-b/modules";
import {
  parseJsonBody,
  waveBAdminClient,
  waveBErrorResponse,
  waveBResultToResponse,
} from "@/app/api/lms/_lib/wave-b-server";

type RouteContext = { params: Promise<{ lessonId: string; attachmentId: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  const { lessonId, attachmentId } = await context.params;
  if (!isUuid(lessonId) || !isUuid(attachmentId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid ID" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const lessonLookup = await lookupLessonCourse(admin, lessonId);
  if (lessonLookup.status === "error") return waveBErrorResponse(lessonLookup.error, "attachment update");
  if (lessonLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Lesson not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, lessonLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "attachment update");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  if (!accessRes.access.canManage) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized to manage attachments" }, { status: 403 });
  }

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const result = await updateLessonAttachment(auth.supabase, lessonId, attachmentId, parsed.body);
  return waveBResultToResponse(result, "attachment update");
}

export async function DELETE(request: Request, context: RouteContext) {
  void request;
  const { lessonId, attachmentId } = await context.params;
  if (!isUuid(lessonId) || !isUuid(attachmentId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid ID" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const lessonLookup = await lookupLessonCourse(admin, lessonId);
  if (lessonLookup.status === "error") return waveBErrorResponse(lessonLookup.error, "attachment delete");
  if (lessonLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Lesson not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, lessonLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "attachment delete");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  if (!accessRes.access.canManage) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized to delete attachments" }, { status: 403 });
  }

  const result = await deleteLessonAttachment(auth.supabase, lessonId, attachmentId);
  return waveBResultToResponse(result, "attachment delete");
}
