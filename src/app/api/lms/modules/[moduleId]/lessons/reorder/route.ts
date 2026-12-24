import { NextResponse } from "next/server";
import {
  isUuid,
  lookupModuleCourse,
  requireActiveWaveBUser,
  resolveCourseAccess,
} from "@/lib/lms-wave-b/auth";
import { reorderSiblings } from "@/lib/lms-wave-b/modules";
import {
  parseJsonBody,
  waveBAdminClient,
  waveBErrorResponse,
  waveBResultToResponse,
} from "@/app/api/lms/_lib/wave-b-server";

type RouteContext = { params: Promise<{ moduleId: string }> };

export async function PUT(request: Request, context: RouteContext) {
  const { moduleId } = await context.params;
  if (!isUuid(moduleId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid moduleId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const modLookup = await lookupModuleCourse(admin, moduleId);
  if (modLookup.status === "error") return waveBErrorResponse(modLookup.error, "lesson reorder");
  if (modLookup.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Module not found" }, { status: 404 });
  }

  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, modLookup.courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "lesson reorder");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  if (!accessRes.access.canManage) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized to manage this module" }, { status: 403 });
  }

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const result = await reorderSiblings(auth.supabase, "lms_lessons", "module_id", moduleId, parsed.body.ids);
  return waveBResultToResponse(result, "lesson reorder");
}
