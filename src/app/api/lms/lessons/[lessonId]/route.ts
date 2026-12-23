import { NextResponse } from "next/server";
import {
  isUuid,
  lookupLessonCourse,
  requireActiveWaveBUser,
  resolveCourseAccess,
} from "@/lib/lms-wave-b/auth";
import {
  deleteModuleLesson,
  listCourseModules,
  updateModuleLesson,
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
  if (lessonLookup.status === "error") return waveBErrorResponse(lessonLookup.error, "lesson");
  if (lessonLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Lesson not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, lessonLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "lesson");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }

  const { access } = accessRes;
  if (!access.canViewStaff && !(access.isEnrolledStudent && access.coursePublished)) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized for this lesson" }, { status: 403 });
  }

  const listRes = await listCourseModules(auth.supabase, lessonLookup.courseId, {
    isStaff: access.canViewStaff,
    enrollmentId: access.enrollmentId,
  });
  if (listRes.status !== "ok") return waveBResultToResponse(listRes, "lesson");

  for (const mod of listRes.data.modules) {
    const lesson = mod.lessons.find((l) => l.id === lessonId);
    if (lesson) {
      return NextResponse.json({ lesson, moduleUnlockState: mod.unlockState });
    }
  }
  return NextResponse.json({ error: "not_found", message: "Lesson not found" }, { status: 404 });
}

export async function PATCH(request: Request, context: RouteContext) {
  const { lessonId } = await context.params;
  if (!isUuid(lessonId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid lessonId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const lessonLookup = await lookupLessonCourse(admin, lessonId);
  if (lessonLookup.status === "error") return waveBErrorResponse(lessonLookup.error, "lesson update");
  if (lessonLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Lesson not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, lessonLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "lesson update");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  if (!accessRes.access.canManage) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized to manage this lesson" }, { status: 403 });
  }

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const result = await updateModuleLesson(auth.supabase, lessonId, parsed.body);
  return waveBResultToResponse(result, "lesson update");
}

export async function DELETE(request: Request, context: RouteContext) {
  void request;
  const { lessonId } = await context.params;
  if (!isUuid(lessonId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid lessonId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const lessonLookup = await lookupLessonCourse(admin, lessonId);
  if (lessonLookup.status === "error") return waveBErrorResponse(lessonLookup.error, "lesson delete");
  if (lessonLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Lesson not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, lessonLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "lesson delete");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  if (!accessRes.access.canManage) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized to delete this lesson" }, { status: 403 });
  }

  const result = await deleteModuleLesson(auth.supabase, lessonId);
  return waveBResultToResponse(result, "lesson delete");
}
