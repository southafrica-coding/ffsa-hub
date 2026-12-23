import { NextResponse } from "next/server";
import { isUuid, requireActiveWaveBUser, resolveCourseAccess } from "@/lib/lms-wave-b/auth";
import { reorderSiblings } from "@/lib/lms-wave-b/modules";
import {
  parseJsonBody,
  waveBAdminClient,
  waveBErrorResponse,
  waveBResultToResponse,
} from "@/app/api/lms/_lib/wave-b-server";

type RouteContext = { params: Promise<{ courseId: string }> };

export async function PUT(request: Request, context: RouteContext) {
  const { courseId } = await context.params;
  if (!isUuid(courseId)) {
    return NextResponse.json({ error: "bad_request", message: "Invalid courseId" }, { status: 400 });
  }

  const auth = await requireActiveWaveBUser();
  if ("response" in auth) return auth.response;

  const admin = waveBAdminClient();
  const accessRes = await resolveCourseAccess(auth.supabase, auth.userId, courseId, admin);
  if (accessRes.status === "error") return waveBErrorResponse(accessRes.error, "module reorder");
  if (accessRes.status === "not_found") {
    return NextResponse.json({ error: "not_found", message: "Course not found" }, { status: 404 });
  }
  if (!accessRes.access.canManage) {
    return NextResponse.json({ error: "forbidden", message: "Not authorized to manage this course" }, { status: 403 });
  }

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const result = await reorderSiblings(auth.supabase, "lms_modules", "course_id", courseId, parsed.body.ids);
  return waveBResultToResponse(result, "module reorder");
}
