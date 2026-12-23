// Training Department LMS Wave A — Cross-school "Needs Grading" Queue.
// Pure builder + Supabase query loader.

import { isClassroomEnrollment } from "@/lib/schools/lms-content";
import type {
  GraderScope,
  GradingQueueFilterStatus,
  GradingQueueItem,
  GradingQueueItemStatus,
  GradingQueueResponse,
  GradingQueueSummary,
  PreviousGradeSummary,
} from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export const DEFAULT_OVERDUE_GRADE_HOURS = 72;

export type RawProgramRow = {
  id: string;
  name: string;
  code: string | null;
};

export type RawCourseRow = {
  id: string;
  program_id: string;
  title: string;
  description?: string | null;
  published: boolean;
};

export type RawAssignmentRow = {
  id: string;
  course_id: string;
  title: string;
  due_at: string | null;
  allow_late: boolean;
  max_points: number | string;
  published: boolean;
};

export type RawEnrollmentRow = {
  id: string;
  program_id: string;
  user_id: string;
  status: string;
  removed_at: string | null;
};

export type RawUserRow = {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  preferred_name?: string | null;
  display_name?: string | null;
  email?: string | null;
};

export type RawSubmissionRow = {
  id: string;
  assignment_id: string;
  enrollment_id: string;
  attempt_no: number;
  status: "draft" | "submitted";
  submitted_at: string | null;
  is_late: boolean;
};

export type RawGradeRow = {
  id: string;
  submission_id: string;
  points: number | string;
  feedback?: string | null;
  graded_at: string;
  released_at: string | null;
};

export type GradingQueueInput = {
  programs: RawProgramRow[];
  courses: RawCourseRow[];
  assignments: RawAssignmentRow[];
  enrollments: RawEnrollmentRow[];
  users: RawUserRow[];
  submissions: RawSubmissionRow[];
  grades: RawGradeRow[];
};

export type GradingQueueOptions = {
  scope: GraderScope;
  programId?: string | null;
  courseId?: string | null;
  status?: GradingQueueFilterStatus;
  overdueHours?: number;
  now?: Date;
};

export function formatStudentName(user: RawUserRow | undefined): string {
  if (!user) return "Unknown student";
  const display = user.display_name?.trim();
  if (display) return display;
  const first = (user.preferred_name ?? user.first_name ?? "").trim();
  const last = (user.last_name ?? "").trim();
  const full = [first, last].filter(Boolean).join(" ").trim();
  if (full) return full;
  return user.email?.trim() || "Unknown student";
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function toNumber(value: number | string): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function matchesStatusFilter(
  queueStatus: GradingQueueItemStatus,
  filter: GradingQueueFilterStatus
): boolean {
  switch (filter) {
    case "ungraded":
      return queueStatus === "needs_grading" || queueStatus === "resubmitted";
    case "needs_grading":
      return queueStatus === "needs_grading";
    case "resubmitted":
      return queueStatus === "resubmitted";
    case "graded_unreleased":
      return queueStatus === "graded_unreleased";
    case "all_pending":
      return true;
  }
}

/**
 * Pure builder for the cross-school "needs grading" queue.
 * Evaluates only active classroom enrollments and submitted attempts,
 * picking the latest submitted attempt per (assignment, enrollment).
 */
export function buildGradingQueue(
  input: GradingQueueInput,
  options: GradingQueueOptions
): GradingQueueResponse {
  const nowMs = (options.now ?? new Date()).getTime();
  const overdueHours = options.overdueHours ?? DEFAULT_OVERDUE_GRADE_HOURS;
  const statusFilter: GradingQueueFilterStatus = options.status ?? "ungraded";
  const programFilter = options.programId ?? null;
  const courseFilter = options.courseId ?? null;

  const allowedProgramSet =
    options.scope === "all" ? null : new Set<string>(options.scope);

  const programsById = new Map(input.programs.map((p) => [p.id, p]));
  const coursesById = new Map(input.courses.map((c) => [c.id, c]));
  const assignmentsById = new Map(input.assignments.map((a) => [a.id, a]));
  const usersById = new Map(input.users.map((u) => [u.id, u]));
  const gradesBySubmissionId = new Map(input.grades.map((g) => [g.submission_id, g]));

  const activeEnrollmentsById = new Map<string, RawEnrollmentRow>();
  for (const enr of input.enrollments) {
    if (isClassroomEnrollment(enr)) {
      activeEnrollmentsById.set(enr.id, enr);
    }
  }

  // Group submitted attempts by (assignment_id, enrollment_id)
  const grouped = new Map<string, RawSubmissionRow[]>();
  for (const sub of input.submissions) {
    if (sub.status !== "submitted" || !sub.submitted_at) continue;
    const key = `${sub.assignment_id}::${sub.enrollment_id}`;
    const list = grouped.get(key);
    if (list) list.push(sub);
    else grouped.set(key, [sub]);
  }

  const allPendingItems: GradingQueueItem[] = [];

  for (const attempts of grouped.values()) {
    attempts.sort((a, b) => a.attempt_no - b.attempt_no);
    const latest = attempts[attempts.length - 1];
    const enrollment = activeEnrollmentsById.get(latest.enrollment_id);
    if (!enrollment) continue;

    const assignment = assignmentsById.get(latest.assignment_id);
    if (!assignment) continue;

    const course = coursesById.get(assignment.course_id);
    if (!course) continue;

    if (allowedProgramSet && !allowedProgramSet.has(course.program_id)) continue;
    if (programFilter && course.program_id !== programFilter) continue;
    if (courseFilter && course.id !== courseFilter) continue;

    const currentGradeRow = gradesBySubmissionId.get(latest.id);
    let queueStatus: GradingQueueItemStatus | null = null;
    if (!currentGradeRow) {
      queueStatus = latest.attempt_no > 1 ? "resubmitted" : "needs_grading";
    } else if (!currentGradeRow.released_at) {
      queueStatus = "graded_unreleased";
    }

    // Already graded & released -> not in queue
    if (!queueStatus) continue;

    // Find most recent prior graded attempt (useful context on resubmissions)
    let previousGrade: PreviousGradeSummary | null = null;
    for (let i = attempts.length - 2; i >= 0; i--) {
      const priorGrade = gradesBySubmissionId.get(attempts[i].id);
      if (priorGrade) {
        previousGrade = {
          attemptNo: attempts[i].attempt_no,
          points: toNumber(priorGrade.points),
          gradedAt: priorGrade.graded_at,
          releasedAt: priorGrade.released_at,
        };
        break;
      }
    }

    const submittedMs = Date.parse(latest.submitted_at!);
    const rawWaitHours = Number.isFinite(submittedMs)
      ? Math.max(0, (nowMs - submittedMs) / 3_600_000)
      : 0;
    const waitHours = round1(rawWaitHours);

    const program = programsById.get(course.program_id);
    const user = usersById.get(enrollment.user_id);

    allPendingItems.push({
      submissionId: latest.id,
      assignmentId: assignment.id,
      assignmentTitle: assignment.title,
      courseId: course.id,
      courseTitle: course.title,
      programId: course.program_id,
      programName: program?.name ?? "Unknown school",
      programCode: program?.code ?? null,
      enrollmentId: enrollment.id,
      studentUserId: enrollment.user_id,
      studentName: formatStudentName(user),
      studentEmail: user?.email ?? null,
      attemptNo: latest.attempt_no,
      totalAttempts: attempts.length,
      isResubmission: latest.attempt_no > 1,
      isLate: latest.is_late,
      queueStatus,
      dueAt: assignment.due_at,
      submittedAt: latest.submitted_at!,
      maxPoints: toNumber(assignment.max_points),
      waitHours,
      isOverdueToGrade: waitHours >= overdueHours,
      previousGrade,
      currentGrade: currentGradeRow
        ? {
            points: toNumber(currentGradeRow.points),
            gradedAt: currentGradeRow.graded_at,
            releasedAt: currentGradeRow.released_at,
          }
        : null,
    });
  }

  // FIFO: oldest waiting submissions first
  const filtered = allPendingItems
    .filter((item) => matchesStatusFilter(item.queueStatus, statusFilter))
    .sort(
      (a, b) =>
        a.submittedAt.localeCompare(b.submittedAt) ||
        a.submissionId.localeCompare(b.submissionId)
    );

  const summary: GradingQueueSummary = {
    total: filtered.length,
    needsGrading: filtered.filter((i) => i.queueStatus === "needs_grading").length,
    resubmitted: filtered.filter((i) => i.queueStatus === "resubmitted").length,
    gradedUnreleased: filtered.filter((i) => i.queueStatus === "graded_unreleased").length,
    overdueToGrade: filtered.filter((i) => i.isOverdueToGrade).length,
    lateSubmissions: filtered.filter((i) => i.isLate).length,
  };

  return {
    items: filtered,
    summary,
    filters: {
      programId: programFilter,
      courseId: courseFilter,
      status: statusFilter,
      overdueHours,
    },
    scope: {
      mode: options.scope === "all" ? "all" : "programs",
      programIds: options.scope === "all" ? null : [...options.scope],
    },
  };
}

/**
 * Loads grading queue data from Supabase using the signed-in user's client
 * (respecting RLS from migrations 305 & 310).
 */
export async function loadGradingQueue(
  supabase: Client,
  options: GradingQueueOptions
): Promise<{ data: GradingQueueResponse | null; error: string | null }> {
  // Determine target program IDs to narrow server-side queries
  let targetProgramIds: string[] | null = null;
  if (options.programId) {
    targetProgramIds = [options.programId];
  } else if (options.scope !== "all") {
    targetProgramIds = options.scope;
  }

  if (targetProgramIds && targetProgramIds.length === 0) {
    return {
      data: buildGradingQueue(
        {
          programs: [],
          courses: [],
          assignments: [],
          enrollments: [],
          users: [],
          submissions: [],
          grades: [],
        },
        options
      ),
      error: null,
    };
  }

  // 1. Courses (narrowed by programId / scope / courseId)
  let courseQuery = supabase
    .from("lms_courses")
    .select("id, program_id, title, published");
  if (targetProgramIds) courseQuery = courseQuery.in("program_id", targetProgramIds);
  if (options.courseId) courseQuery = courseQuery.eq("id", options.courseId);

  const { data: coursesData, error: coursesErr } = await courseQuery;
  if (coursesErr) return { data: null, error: coursesErr.message };
  const courses = (coursesData ?? []) as RawCourseRow[];
  if (courses.length === 0) {
    return {
      data: buildGradingQueue(
        {
          programs: [],
          courses: [],
          assignments: [],
          enrollments: [],
          users: [],
          submissions: [],
          grades: [],
        },
        options
      ),
      error: null,
    };
  }

  const courseIds = courses.map((c) => c.id);
  const programIds = [...new Set(courses.map((c) => c.program_id))];

  // 2. Programs + assignments in parallel
  const [programsRes, assignmentsRes] = await Promise.all([
    supabase.from("programs").select("id, name, code").in("id", programIds),
    supabase
      .from("lms_assignments")
      .select("id, course_id, title, due_at, allow_late, max_points, published")
      .in("course_id", courseIds),
  ]);

  if (programsRes.error) return { data: null, error: programsRes.error.message };
  if (assignmentsRes.error) return { data: null, error: assignmentsRes.error.message };

  const programs = (programsRes.data ?? []) as RawProgramRow[];
  const assignments = (assignmentsRes.data ?? []) as RawAssignmentRow[];
  if (assignments.length === 0) {
    return {
      data: buildGradingQueue(
        {
          programs,
          courses,
          assignments: [],
          enrollments: [],
          users: [],
          submissions: [],
          grades: [],
        },
        options
      ),
      error: null,
    };
  }

  const assignmentIds = assignments.map((a) => a.id);

  // 3. Submitted attempts for those assignments
  const { data: submissionsData, error: submissionsErr } = await supabase
    .from("lms_submissions")
    .select("id, assignment_id, enrollment_id, attempt_no, status, submitted_at, is_late")
    .in("assignment_id", assignmentIds)
    .eq("status", "submitted");

  if (submissionsErr) return { data: null, error: submissionsErr.message };
  const submissions = (submissionsData ?? []) as RawSubmissionRow[];
  if (submissions.length === 0) {
    return {
      data: buildGradingQueue(
        {
          programs,
          courses,
          assignments,
          enrollments: [],
          users: [],
          submissions: [],
          grades: [],
        },
        options
      ),
      error: null,
    };
  }

  const submissionIds = submissions.map((s) => s.id);
  const enrollmentIds = [...new Set(submissions.map((s) => s.enrollment_id))];

  // 4. Grades + enrollments in parallel
  const [gradesRes, enrollmentsRes] = await Promise.all([
    supabase
      .from("lms_grades")
      .select("id, submission_id, points, graded_at, released_at")
      .in("submission_id", submissionIds),
    supabase
      .from("enrollments")
      .select("id, program_id, user_id, status, removed_at")
      .in("id", enrollmentIds),
  ]);

  if (gradesRes.error) return { data: null, error: gradesRes.error.message };
  if (enrollmentsRes.error) return { data: null, error: enrollmentsRes.error.message };

  const grades = (gradesRes.data ?? []) as RawGradeRow[];
  const enrollments = (enrollmentsRes.data ?? []) as RawEnrollmentRow[];
  const userIds = [...new Set(enrollments.map((e) => e.user_id))];

  // 5. Student names/emails
  let users: RawUserRow[] = [];
  if (userIds.length > 0) {
    const { data: usersData, error: usersErr } = await supabase
      .from("users")
      .select("id, first_name, last_name, preferred_name, display_name, email")
      .in("id", userIds);
    if (usersErr) return { data: null, error: usersErr.message };
    users = (usersData ?? []) as RawUserRow[];
  }

  return {
    data: buildGradingQueue(
      {
        programs,
        courses,
        assignments,
        enrollments,
        users,
        submissions,
        grades,
      },
      options
    ),
    error: null,
  };
}
