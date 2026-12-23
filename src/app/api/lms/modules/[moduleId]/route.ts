import { NextResponse } from "next/server";
import {
  isUuid,
  lookupModuleCourse,
  requireActiveWaveBUser,
  resolveCourseAccess,
} from "@/lib/lms-wave-b/auth";
import {
  deleteCourseModule,
  listCourseModules,
  updateCourseModule,
} from "@/lib/lms-wave-b/modules";
import {
  parseJsonBody,
  waveBAdminClient,
  waveBErrorResponse,
  waveBResultToResponse,
} from "@/app/api/lms/_lib/wave-b-server";

type RouteContext = { params: Promise<{ moduleId: string }> };

export async function GET(request: Request, context: RouteContext) {
  void request;
  const { moduleId } = await context.params;
  if (!isUuid(moduleId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid moduleId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const modLookup = await lookupModuleCourse(admin, moduleId);
  if (modLookup.status === "error") return waveBErrorResponse(modLookup.error, "module");
  if (modLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Module not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, modLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "module");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }

  const { access } = accessRes;
  if (!access.canViewStaff && !(access.isEnrolledStudent && access.coursePublished)) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized for this module" }, { status: 403 });
  }

  const listRes = await listCourseModules(auth.supabase, modLookup.courseId, {
    isStaff: access.canViewStaff,
    enrollmentId: access.enrollmentId,
  });
  if (listRes.status !== "ok") return waveBResultToResponse(listRes, "module");
  const found = listRes.data.modules.find((m) => m.id === moduleId);
  if (!found) {
    return NextResponse.json({ error: "not_found", message: "Module not found" }, { status: 404 });
  }
  return NextResponse.json({ module: found });
}

export async function PATCH(request: Request, context: RouteContext) {
  const { moduleId } = await context.params;
  if (!isUuid(moduleId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid moduleId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const modLookup = await lookupModuleCourse(admin, moduleId);
  if (modLookup.status === "error") return waveBErrorResponse(modLookup.error, "module update");
  if (modLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Module not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, modLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "module update");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  if (!accessRes.access.canManage) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized to manage this module" }, { status: 403 });
  }

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const result = await updateCourseModule(auth.supabase, moduleId, parsed.body);
  return waveBResultToResponse(result, "module update");
}

export async function DELETE(request: Request, context: RouteContext) {
  void request;
  const { moduleId } = await context.params;
  if (!isUuid(moduleId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid moduleId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const modLookup = await lookupModuleCourse(admin, moduleId);
  if (modLookup.status === "error") return waveBErrorResponse(modLookup.error, "module delete");
  if (modLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Module not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, modLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "module delete");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  if (!accessRes.access.canManage) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized to delete this module" }, { status: 403 });
  }

  const result = await deleteCourseModule(auth.supabase, moduleId);
  return waveBResultToResponse(result, "module delete");
}
