import {
  LESSON_PROGRESS_STATUSES,
  type CourseProgressRowDto,
  type LessonProgressDto,
  type LessonProgressStatus,
  type StudentLookup,
  type WaveBResult,
} from "./types";
import { extractPgError, formatDisplayName, isUuid } from "./auth";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

type DbProgressRpcRow = {
  program_id: string;
  program_name: string;
  course_id: string;
  course_title: string;
  enrollment_id: string;
  student_user_id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  enrollment_status: string;
  viewer_role: "staff" | "student";
  total_lessons: number;
  completed_lessons: number;
  in_progress_lessons: number;
  not_started_lessons: number;
  completion_pct: number | string;
  last_activity_at: string | null;
};

type DbLessonProgressRow = {
  id: string;
  enrollment_id: string;
  lesson_id: string;
  course_id: string;
  student_user_id: string;
  status: LessonProgressStatus;
  progress_pct: number;
  last_position_seconds: number | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

function mapLessonProgress(row: DbLessonProgressRow): LessonProgressDto {
  return {
    id: row.id,
    enrollmentId: row.enrollment_id,
    lessonId: row.lesson_id,
    courseId: row.course_id,
    studentUserId: row.student_user_id,
    status: row.status,
    progressPct: row.progress_pct,
    lastPositionSeconds: row.last_position_seconds,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapProgressRpcRow(
  row: DbProgressRpcRow,
  email: string | null
): CourseProgressRowDto {
  return {
    programId: row.program_id,
    programName: row.program_name,
    courseId: row.course_id,
    courseTitle: row.course_title,
    enrollmentId: row.enrollment_id,
    studentUserId: row.student_user_id,
    firstName: row.first_name,
    lastName: row.last_name,
    preferredName: row.preferred_name,
    displayName: formatDisplayName(row.first_name, row.last_name, row.preferred_name),
    email,
    enrollmentStatus: row.enrollment_status,
    viewerRole: row.viewer_role,
    totalLessons: Number(row.total_lessons ?? 0),
    completedLessons: Number(row.completed_lessons ?? 0),
    inProgressLessons: Number(row.in_progress_lessons ?? 0),
    notStartedLessons: Number(row.not_started_lessons ?? 0),
    completionPct: Number(row.completion_pct ?? 0),
    lastActivityAt: row.last_activity_at,
  };
}

/**
 * Student upserts their own progress for a lesson in a course.
 * Mig 543 guard trigger enforces active enrollment, published lesson/module/course,
 * and pins started_at / completed_at to server now().
 */
export async function upsertLessonProgress(
  supabase: Client,
  params: {
    courseId: string;
    enrollmentId: string;
    studentUserId: string;
    body: Record<string, unknown>;
  }
): Promise<WaveBResult<LessonProgressDto>> {
  const { courseId, enrollmentId, studentUserId, body } = params;
  const lessonId = body.lessonId;
  if (!isUuid(lessonId as string)) {
    return { status: "bad_request", message: "lessonId must be a valid UUID" };
  }

  const status = body.status;
  if (
    typeof status !== "string" ||
    !LESSON_PROGRESS_STATUSES.includes(status as LessonProgressStatus)
  ) {
    return {
      status: "bad_request",
      message: `status must be one of: ${LESSON_PROGRESS_STATUSES.join(", ")}`,
    };
  }

  let progressPct: number;
  if (body.progressPct !== undefined) {
    if (
      typeof body.progressPct !== "number" ||
      !Number.isInteger(body.progressPct) ||
      body.progressPct < 0 ||
      body.progressPct > 100
    ) {
      return { status: "bad_request", message: "progressPct must be an integer 0..100" };
    }
    progressPct = body.progressPct;
  } else {
    progressPct = status === "completed" ? 100 : status === "not_started" ? 0 : 50;
  }

  if (status === "completed") progressPct = 100;
  if (status === "not_started") progressPct = 0;

  let lastPositionSeconds: number | null = null;
  if (body.lastPositionSeconds !== undefined && body.lastPositionSeconds !== null) {
    if (
      typeof body.lastPositionSeconds !== "number" ||
      !Number.isInteger(body.lastPositionSeconds) ||
      body.lastPositionSeconds < 0
    ) {
      return {
        status: "bad_request",
        message: "lastPositionSeconds must be a non-negative integer",
      };
    }
    lastPositionSeconds = body.lastPositionSeconds;
  }

  const { data, error } = await supabase
    .from("lms_lesson_progress")
    .upsert(
      {
        enrollment_id: enrollmentId,
        lesson_id: lessonId,
        course_id: courseId,
        student_user_id: studentUserId,
        status,
        progress_pct: progressPct,
        last_position_seconds: lastPositionSeconds,
      },
      { onConflict: "enrollment_id,lesson_id" }
    )
    .select(
      "id, enrollment_id, lesson_id, course_id, student_user_id, status, progress_pct, last_position_seconds, started_at, completed_at, created_at, updated_at"
    )
    .single();

  if (error) return { status: "error", error: extractPgError(error) };
  return { status: "ok", data: mapLessonProgress(data as DbLessonProgressRow) };
}

export type StaffCourseProgressSummary = {
  courseId: string;
  viewerRole: "staff";
  summary: {
    enrolledStudents: number;
    completedStudents: number;
    averageCompletionPct: number;
  };
  students: CourseProgressRowDto[];
};

export type StudentCourseProgressSummary = {
  courseId: string;
  viewerRole: "student";
  course: CourseProgressRowDto | null;
  lessons: LessonProgressDto[];
};

/**
 * Loads per-course progress using migration 543's SECURITY DEFINER RPC
 * lms_course_progress_rows(p_course_id) so Training & program staff never hit
 * enrollments/users RLS blocks.
 */
export async function loadCourseProgress(
  supabase: Client,
  courseId: string,
  options: {
    isStaff: boolean;
    enrollmentId: string | null;
    studentLookup?: StudentLookup;
  }
): Promise<WaveBResult<StaffCourseProgressSummary | StudentCourseProgressSummary>> {
  const { data: rpcRows, error: rpcErr } = await supabase.rpc("lms_course_progress_rows", {
    p_course_id: courseId,
  });
  if (rpcErr) return { status: "error", error: extractPgError(rpcErr) };

  const rawRows = (rpcRows ?? []) as DbProgressRpcRow[];

  if (options.isStaff) {
    const profiles = options.studentLookup
      ? await options.studentLookup(rawRows.map((r) => r.student_user_id))
      : new Map();

    const students = rawRows.map((r) =>
      mapProgressRpcRow(r, profiles.get(r.student_user_id)?.email ?? null)
    );
    const enrolledStudents = students.length;
    const completedStudents = students.filter(
      (s) => s.totalLessons > 0 && s.completedLessons >= s.totalLessons
    ).length;
    const averageCompletionPct =
      enrolledStudents > 0
        ? Math.round(
            (students.reduce((sum, s) => sum + s.completionPct, 0) / enrolledStudents) * 100
          ) / 100
        : 0;

    return {
      status: "ok",
      data: {
        courseId,
        viewerRole: "staff",
        summary: {
          enrolledStudents,
          completedStudents,
          averageCompletionPct,
        },
        students,
      },
    };
  }

  // Student view: own course summary + per-lesson progress
  const ownRow =
    rawRows.find((r) => r.enrollment_id === options.enrollmentId) ?? rawRows[0] ?? null;

  let lessonRows: DbLessonProgressRow[] = [];
  if (options.enrollmentId) {
    const { data: lpData, error: lpErr } = await supabase
      .from("lms_lesson_progress")
      .select(
        "id, enrollment_id, lesson_id, course_id, student_user_id, status, progress_pct, last_position_seconds, started_at, completed_at, created_at, updated_at"
      )
      .eq("enrollment_id", options.enrollmentId)
      .eq("course_id", courseId)
      .order("updated_at", { ascending: false });
    if (lpErr) return { status: "error", error: extractPgError(lpErr) };
    lessonRows = (lpData ?? []) as DbLessonProgressRow[];
  }

  return {
    status: "ok",
    data: {
      courseId,
      viewerRole: "student",
      course: ownRow ? mapProgressRpcRow(ownRow, null) : null,
      lessons: lessonRows.map(mapLessonProgress),
    },
  };
}

/**
 * Loads the authenticated student's own progress across all enrolled published courses.
 */
export async function loadMyProgress(
  supabase: Client,
  studentUserId: string
): Promise<
  WaveBResult<{
    summary: {
      totalCourses: number;
      completedCourses: number;
      totalLessons: number;
      completedLessons: number;
      overallCompletionPct: number;
    };
    courses: CourseProgressRowDto[];
  }>
> {
  const { data: rpcRows, error: rpcErr } = await supabase.rpc("lms_course_progress_rows", {
    p_course_id: null,
  });
  if (rpcErr) return { status: "error", error: extractPgError(rpcErr) };

  // Filter strictly to the caller's own student rows (even if caller is also staff)
  const ownRows = ((rpcRows ?? []) as DbProgressRpcRow[]).filter(
    (r) => r.student_user_id === studentUserId
  );

  const courses = ownRows.map((r) => mapProgressRpcRow(r, null));
  const totalCourses = courses.length;
  const completedCourses = courses.filter(
    (c) => c.totalLessons > 0 && c.completedLessons >= c.totalLessons
  ).length;
  const totalLessons = courses.reduce((sum, c) => sum + c.totalLessons, 0);
  const completedLessons = courses.reduce((sum, c) => sum + c.completedLessons, 0);
  const overallCompletionPct =
    totalLessons > 0 ? Math.round((completedLessons / totalLessons) * 10000) / 100 : 0;

  return {
    status: "ok",
    data: {
      summary: {
        totalCourses,
        completedCourses,
        totalLessons,
        completedLessons,
        overallCompletionPct,
      },
      courses,
    },
  };
}
