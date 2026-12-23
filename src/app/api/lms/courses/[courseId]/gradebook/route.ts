import { NextRequest, NextResponse } from "next/server";
import { authorizeLmsGrader, canGradeProgram, isUuid } from "@/lib/lms/auth";
import { loadCourseGradebook } from "@/lib/lms/gradebook";

type RouteContext = {
  params: Promise<{ courseId: string }>;
};

export async function GET(request: NextRequest, context: RouteContext) {
  const { courseId } = await context.params;
  if (!isUuid(courseId)) {
    return NextResponse.json({ error: "Invalid courseId" }, { status: 400 });
  }

  const auth = await authorizeLmsGrader();
  if ("response" in auth) return auth.response;

  // Verify course exists and caller is authorized to grade its program.
  // lms_courses is added by migration 305 and not yet in generated Database types.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = auth.supabase as any;
  const { data: course, error: courseErr } = await db
    .from("lms_courses")
    .select("id, program_id")
    .eq("id", courseId)
    .maybeSingle();

  if (courseErr) {
    return NextResponse.json({ error: courseErr.message }, { status: 500 });
  }
  if (!course) {
    return NextResponse.json({ error: "Course not found" }, { status: 404 });
  }
  if (!canGradeProgram(auth.access.scope, course.program_id as string)) {
    return NextResponse.json({ error: "Not authorized for this course" }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const includeUnpublishedParam = searchParams.get("includeUnpublished");
  const includeUnpublished = includeUnpublishedParam !== "false";

  const result = await loadCourseGradebook(auth.supabase, courseId, {
    includeUnpublished,
  });

  if (result.status === "not_found") {
    return NextResponse.json({ error: "Course not found" }, { status: 404 });
  }
  if (result.status === "error") {
    return NextResponse.json({ error: result.error }, { status: 500 });
  }

  return NextResponse.json(result.data);
}
