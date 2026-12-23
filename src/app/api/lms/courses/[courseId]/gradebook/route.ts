import { NextRequest, NextResponse } from "next/server";
import { authorizeLmsGrader, canGradeProgram, isUuid } from "@/lib/lms/auth";
import { loadCourseGradebook, lookupCourseProgram } from "@/lib/lms/gradebook";
import { lmsAdminClient, lmsServerError, studentEmailLookup } from "../../../_lib/server";

type RouteContext = {
  params: Promise<{ courseId: string }>;
};

export async function GET(_request: NextRequest, context: RouteContext) {
  const { courseId } = await context.params;
  if (!isUuid(courseId)) {
    return NextResponse.json({ error: "Invalid courseId" }, { status: 400 });
  }

  const auth = await authorizeLmsGrader();
  if ("response" in auth) return auth.response;

  // Resolve the course's program with the service role so a grader outside
  // the school gets 403, not a 404 caused by RLS hiding the course (S3).
  const admin = lmsAdminClient();
  const lookup = await lookupCourseProgram(admin, courseId);
  if (lookup.status === "error") return lmsServerError(lookup.error, "the gradebook");
  if (lookup.status === "not_found") {
    return NextResponse.json({ error: "Course not found" }, { status: 404 });
  }
  if (!canGradeProgram(auth.access.scope, lookup.programId)) {
    return NextResponse.json({ error: "Not authorized for this course" }, { status: 403 });
  }

  const result = await loadCourseGradebook(
    auth.supabase,
    courseId,
    {},
    { emails: studentEmailLookup(admin) }
  );

  if (result.status === "not_found") {
    return NextResponse.json({ error: "Course not found" }, { status: 404 });
  }
  if (result.status === "error") return lmsServerError(result.error, "the gradebook");
  if (result.status === "forbidden") {
    return NextResponse.json({ error: "Not authorized for this course" }, { status: 403 });
  }

  return NextResponse.json(result.data);
}
