import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { accountIsActive } from "@/lib/auth/grant-scope";
import { getAccessibleSchoolsProgramIds } from "@/lib/auth/schools-program-access";
import type { WaveBError } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export const TRAINING_DEPARTMENT_SLUG = "training";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INACTIVE_ENROLLMENT_STATUSES = new Set(["dismissed", "decided_to_leave"]);

export function isUuid(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/**
 * Detects missing tables, views, or RPCs when migrations 542-544 haven't been
 * applied yet so API routes return a clean 503 lms_unavailable.
 */
export function isMissingLmsObject(error: WaveBError | string | null | undefined): boolean {
  if (!error) return false;
  const code = typeof error === "string" ? "" : (error.code ?? "");
  const message = typeof error === "string" ? error : (error.message ?? "");
  return (
    code === "42P01" ||
    code === "42883" ||
    code === "PGRST202" ||
    code === "PGRST205" ||
    /could not find the (table|function|relation)/i.test(message) ||
    /relation .* does not exist/i.test(message)
  );
}

export function extractPgError(error: unknown): WaveBError {
  if (error && typeof error === "object") {
    const e = error as { code?: unknown; message?: unknown };
    return {
      code: typeof e.code === "string" ? e.code : undefined,
      message: typeof e.message === "string" ? e.message : "Database error",
    };
  }
  return { message: typeof error === "string" ? error : "Database error" };
}

/** Split a list into PostgREST-safe chunks for .in(...) queries. */
export function chunk<T>(items: T[], size = 200): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

/** Paginate a Supabase query beyond PostgREST's 1,000-row default cap. */
export async function fetchAllPages<T>(
  buildPage: (from: number, to: number) => Promise<{ data: T[] | null; error: unknown }>,
  pageSize = 1000,
  maxPages = 50
): Promise<{ data: T[]; error: WaveBError | null }> {
  const all: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const { data, error } = await buildPage(from, to);
    if (error) return { data: [], error: extractPgError(error) };
    const rows = data ?? [];
    all.push(...rows);
    if (rows.length < pageSize) break;
  }
  return { data: all, error: null };
}

export function formatDisplayName(
  firstName: string | null | undefined,
  lastName: string | null | undefined,
  preferredName: string | null | undefined
): string {
  const first = (preferredName ?? "").trim() || (firstName ?? "").trim();
  const last = (lastName ?? "").trim();
  const combined = [first, last].filter(Boolean).join(" ").trim();
  return combined || "Student";
}

export type WaveBAuthSuccess = {
  supabase: Awaited<ReturnType<typeof createClient>>;
  userId: string;
};

export type WaveBAuthResult = WaveBAuthSuccess | { response: NextResponse };

export async function requireActiveWaveBUser(): Promise<WaveBAuthResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const active = await accountIsActive(supabase, user.id);
  if (!active) {
    return {
      response: NextResponse.json({ error: "Account is not active" }, { status: 403 }),
    };
  }
  return { supabase, userId: user.id };
}

async function isActiveTrainingMember(supabase: Client, userId: string): Promise<boolean> {
  const { data: ministry, error: minErr } = await supabase
    .from("staff_ministries")
    .select("id")
    .eq("slug", TRAINING_DEPARTMENT_SLUG)
    // Match migration 540 lms_training_ministry_id(): a deactivated Training
    // department grants no Training-member access (PR #906 S6).
    .eq("is_active", true)
    .maybeSingle();
  if (minErr || !ministry?.id) return false;

  const { data: member, error: memErr } = await supabase
    .from("staff_ministry_members")
    .select("staff_ministry_id")
    .eq("user_id", userId)
    .eq("staff_ministry_id", ministry.id)
    .eq("status", "active")
    .maybeSingle();
  return !memErr && Boolean(member);
}

async function callBoolRpc(supabase: Client, fnName: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc(fnName);
    if (error) return false;
    return data === true;
  } catch {
    return false;
  }
}

export type CourseAccess = {
  courseId: string;
  programId: string;
  coursePublished: boolean;
  canManage: boolean;
  canGrade: boolean;
  canViewStaff: boolean;
  isAdmin: boolean;
  isEnrolledStudent: boolean;
  enrollmentId: string | null;
};

/**
 * Resolves a caller's Wave B capabilities for a course.
 *
 * Honors Jack's 23 Dec decision: all active Training department members
 * (staff_ministry_members for 'training') + 540's lms_training_can_manage()
 * have cross-school course/module/quiz management and grading access,
 * alongside unscoped admins/schools managers, program leaders, and program staff.
 * Never calls unscoped has_permission() (migration 539 caveat).
 */
export async function resolveCourseAccess(
  supabase: Client,
  userId: string,
  courseId: string,
  lookupClient?: Client
): Promise<
  | { status: "ok"; access: CourseAccess }
  | { status: "not_found" }
  | { status: "error"; error: WaveBError }
> {
  const reader = lookupClient ?? supabase;
  const { data: course, error: courseErr } = await reader
    .from("lms_courses")
    .select("id, program_id, published")
    .eq("id", courseId)
    .maybeSingle();

  if (courseErr) return { status: "error", error: extractPgError(courseErr) };
  if (!course) return { status: "not_found" };

  const programId = course.program_id as string;

  const [
    schoolsAccess,
    trainingMember,
    trainingManageRpc,
    trainingViewRpc,
    leaderRes,
    staffRes,
    enrollmentRes,
  ] = await Promise.all([
    getAccessibleSchoolsProgramIds(supabase, userId),
    isActiveTrainingMember(supabase, userId),
    callBoolRpc(supabase, "lms_training_can_manage"),
    callBoolRpc(supabase, "lms_training_can_view"),
    supabase
      .from("program_leaders")
      .select("program_id")
      .eq("user_id", userId)
      .eq("program_id", programId)
      .maybeSingle(),
    supabase
      .from("program_staff")
      .select("program_id")
      .eq("user_id", userId)
      .eq("program_id", programId)
      .maybeSingle(),
    supabase
      .from("enrollments")
      .select("id, status")
      .eq("user_id", userId)
      .eq("program_id", programId)
      .is("removed_at", null)
      .order("created_at", { ascending: false })
      .limit(5),
  ]);

  const hasSchoolsGlobal = schoolsAccess === "all";
  const hasSchoolsProgram =
    Array.isArray(schoolsAccess) && schoolsAccess.includes(programId);
  const isProgramLeader = !leaderRes.error && Boolean(leaderRes.data);
  const isProgramStaff = !staffRes.error && Boolean(staffRes.data);

  // Per Jack's 23 Dec decision & mig 540: all active Training members can manage/grade cross-school
  const canManage =
    hasSchoolsGlobal ||
    hasSchoolsProgram ||
    isProgramLeader ||
    trainingMember ||
    trainingManageRpc;
  const canGrade = canManage || isProgramStaff;
  const canViewStaff = canGrade || trainingViewRpc;

  const activeEnrollment = ((enrollmentRes.data ?? []) as Array<{ id: string; status: string }>).find(
    (e) => !INACTIVE_ENROLLMENT_STATUSES.has(e.status)
  );

  return {
    status: "ok",
    access: {
      courseId,
      programId,
      coursePublished: Boolean(course.published),
      canManage,
      canGrade,
      canViewStaff,
      isAdmin: hasSchoolsGlobal,
      isEnrolledStudent: Boolean(activeEnrollment),
      enrollmentId: activeEnrollment?.id ?? null,
    },
  };
}

export async function lookupModuleCourse(
  client: Client,
  moduleId: string
): Promise<
  | { status: "ok"; courseId: string }
  | { status: "not_found" }
  | { status: "error"; error: WaveBError }
> {
  const { data, error } = await client
    .from("lms_modules")
    .select("course_id")
    .eq("id", moduleId)
    .maybeSingle();
  if (error) return { status: "error", error: extractPgError(error) };
  if (!data?.course_id) return { status: "not_found" };
  return { status: "ok", courseId: data.course_id as string };
}

export async function lookupLessonCourse(
  client: Client,
  lessonId: string
): Promise<
  | { status: "ok"; courseId: string; moduleId: string }
  | { status: "not_found" }
  | { status: "error"; error: WaveBError }
> {
  const { data: lesson, error: lessonErr } = await client
    .from("lms_lessons")
    .select("id, module_id")
    .eq("id", lessonId)
    .maybeSingle();
  if (lessonErr) return { status: "error", error: extractPgError(lessonErr) };
  if (!lesson?.module_id) return { status: "not_found" };

  const mod = await lookupModuleCourse(client, lesson.module_id as string);
  if (mod.status !== "ok") return mod;
  return { status: "ok", courseId: mod.courseId, moduleId: lesson.module_id as string };
}

export async function lookupQuizCourse(
  client: Client,
  quizId: string
): Promise<
  | { status: "ok"; courseId: string }
  | { status: "not_found" }
  | { status: "error"; error: WaveBError }
> {
  const { data, error } = await client
    .from("lms_quizzes")
    .select("course_id")
    .eq("id", quizId)
    .maybeSingle();
  if (error) return { status: "error", error: extractPgError(error) };
  if (!data?.course_id) return { status: "not_found" };
  return { status: "ok", courseId: data.course_id as string };
}
