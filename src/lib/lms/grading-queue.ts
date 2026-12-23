// Training Department LMS Wave A — Cross-school "Needs Grading" Queue.
// Pure builder + Supabase query loader.

import {
  fetchByIds,
  isLms541ActiveEnrollment,
  loadAuthorizedRoster,
  type EmailLookup,
  type LmsLoadError,
  type RosterEnrollment,
  type RosterUser,
} from "./roster";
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
    if (isLms541ActiveEnrollment(enr)) {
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

export type GradingQueueLoadDeps = {
  /** Service-role email lookup, limited to student ids the 541 RPC authorized. */
  emails?: EmailLookup;
};

export type GradingQueueLoadResult = {
  data: GradingQueueResponse | null;
  error: LmsLoadError | null;
};

function emptyQueue(options: GradingQueueOptions): GradingQueueResponse {
  return buildGradingQueue(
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
  );
}

/**
 * Loads the cross-school grading queue.
 *
 * Roster + student names come from 541's SECURITY DEFINER
 * \`lms_gradebook_rows\` (called with the caller's session client), never from
 * \`enrollments\` / \`users\` directly, which RLS hides from program staff,
 * program leaders and Training staff. Courses, assignments, submitted
 * attempts and grades are read with the session client; 540 lets school
 * graders and Training view them.
 *
 * Contract (aligned with 541 \`lms_needs_grading_rows\`): published courses
 * and published assignments only; active enrolments per 541.
 */
export async function loadGradingQueue(
  supabase: Client,
  options: GradingQueueOptions,
  deps: GradingQueueLoadDeps = {}
): Promise<GradingQueueLoadResult> {
  let targetProgramIds: string[] | null = null;
  if (options.programId) {
    targetProgramIds = [options.programId];
  } else if (options.scope !== "all") {
    targetProgramIds = options.scope;
  }
  if (targetProgramIds && targetProgramIds.length === 0) {
    return { data: emptyQueue(options), error: null };
  }

  // 1. Authorized roster + names (541 RPC)
  const rosterFilters: Array<{ programId: string | null; courseId: string | null }> =
    targetProgramIds === null
      ? [{ programId: null, courseId: options.courseId ?? null }]
      : targetProgramIds.map((programId) => ({ programId, courseId: options.courseId ?? null }));

  const rosterEnrollments: RosterEnrollment[] = [];
  const rosterUsers = new Map<string, RosterUser>();
  const programNames = new Map<string, string>();
  for (const f of rosterFilters) {
    const roster = await loadAuthorizedRoster(supabase, f, deps.emails);
    if (roster.error || !roster.data) return { data: null, error: roster.error ?? { message: "roster" } };
    rosterEnrollments.push(...roster.data.enrollments);
    for (const u of roster.data.users) if (!rosterUsers.has(u.id)) rosterUsers.set(u.id, u);
    for (const [id, name] of roster.data.programNames) programNames.set(id, name);
  }
  if (rosterEnrollments.length === 0) return { data: emptyQueue(options), error: null };

  const courseIds = [...new Set(rosterEnrollments.map((e) => e.course_id))];

  // 2. Published courses (RPC already limits to published; re-check defensively)
  const coursesRes = await fetchByIds<RawCourseRow>(courseIds, (part) =>
    supabase
      .from("lms_courses")
      .select("id, program_id, title, published")
      .in("id", part)
      .eq("published", true)
      .order("id", { ascending: true })
  );
  if (coursesRes.error) return { data: null, error: coursesRes.error };
  const courses = coursesRes.data;
  if (courses.length === 0) return { data: emptyQueue(options), error: null };
  const publishedCourseIds = new Set(courses.map((c) => c.id));

  const programIds = [...new Set(courses.map((c) => c.program_id))];
  const [programsRes, assignmentsRes] = await Promise.all([
    fetchByIds<RawProgramRow>(programIds, (part) =>
      supabase.from("programs").select("id, name, code").in("id", part).order("id", { ascending: true })
    ),
    fetchByIds<RawAssignmentRow>([...publishedCourseIds], (part) =>
      supabase
        .from("lms_assignments")
        .select("id, course_id, title, due_at, allow_late, max_points, published")
        .in("course_id", part)
        .eq("published", true)
        .order("id", { ascending: true })
    ),
  ]);
  if (programsRes.error) return { data: null, error: programsRes.error };
  if (assignmentsRes.error) return { data: null, error: assignmentsRes.error };

  const programsById = new Map(programsRes.data.map((p) => [p.id, p]));
  const programs: RawProgramRow[] = programIds.map(
    (id) =>
      programsById.get(id) ?? { id, name: programNames.get(id) ?? "Unknown school", code: null }
  );
  const assignments = assignmentsRes.data;
  if (assignments.length === 0) return { data: emptyQueue(options), error: null };

  // 3. Submitted attempts
  const submissionsRes = await fetchByIds<RawSubmissionRow>(
    assignments.map((a) => a.id),
    (part) =>
      supabase
        .from("lms_submissions")
        .select("id, assignment_id, enrollment_id, attempt_no, status, submitted_at, is_late")
        .in("assignment_id", part)
        .eq("status", "submitted")
        .order("id", { ascending: true })
  );
  if (submissionsRes.error) return { data: null, error: submissionsRes.error };
  const submissions = submissionsRes.data;

  // 4. Grades
  const gradesRes = await fetchByIds<RawGradeRow>(
    submissions.map((s) => s.id),
    (part) =>
      supabase
        .from("lms_grades")
        .select("id, submission_id, points, graded_at, released_at")
        .in("submission_id", part)
        .order("id", { ascending: true })
  );
  if (gradesRes.error) return { data: null, error: gradesRes.error };

  const enrollments: RawEnrollmentRow[] = rosterEnrollments
    .filter((e) => publishedCourseIds.has(e.course_id))
    .map((e) => ({
      id: e.id,
      program_id: e.program_id,
      user_id: e.user_id,
      status: e.status,
      removed_at: e.removed_at,
    }));

  return {
    data: buildGradingQueue(
      {
        programs,
        courses,
        assignments,
        enrollments,
        users: [...rosterUsers.values()],
        submissions,
        grades: gradesRes.data,
      },
      options
    ),
    error: null,
  };
}
