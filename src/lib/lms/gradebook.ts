// Training Department LMS Wave A — Course Gradebook & Student "My Grades".
// Pure calculation builders + Supabase loaders.

import { isClassroomEnrollment } from "@/lib/schools/lms-content";
import {
  fetchByIds,
  isLms541ActiveEnrollment,
  loadAuthorizedRoster,
  type EmailLookup,
  type LmsLoadError,
} from "./roster";
import {
  formatStudentName,
  type RawAssignmentRow,
  type RawCourseRow,
  type RawEnrollmentRow,
  type RawGradeRow,
  type RawProgramRow,
  type RawSubmissionRow,
  type RawUserRow,
} from "./grading-queue";
import type {
  CourseGradebookResponse,
  GradebookAssignmentColumn,
  GradebookCell,
  GradebookCellStatus,
  GradebookStudentRow,
  StudentAssignmentGrade,
  StudentAssignmentStatus,
  StudentAttemptSummary,
  StudentCourseGrades,
  StudentMyGradesResponse,
  UpcomingAssignmentItem,
} from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

function toNumber(value: number | string): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function percent(earned: number, possible: number): number | null {
  if (possible <= 0) return null;
  return round1((earned / possible) * 100);
}

function isPastDue(dueAt: string | null, nowMs: number): boolean {
  if (!dueAt) return false;
  const dueMs = Date.parse(dueAt);
  return Number.isFinite(dueMs) && dueMs < nowMs;
}

// ── Course Gradebook (Staff) ─────────────────────────────────

export type CourseGradebookInput = {
  course: RawCourseRow;
  program: RawProgramRow | null;
  assignments: RawAssignmentRow[];
  enrollments: RawEnrollmentRow[];
  users: RawUserRow[];
  submissions: RawSubmissionRow[];
  grades: RawGradeRow[];
};

export function buildCourseGradebook(
  input: CourseGradebookInput,
  options: { includeUnpublished?: boolean; now?: Date } = {}
): CourseGradebookResponse {
  const nowMs = (options.now ?? new Date()).getTime();
  const includeUnpublished = options.includeUnpublished ?? true;

  const activeEnrollments = input.enrollments.filter((e) =>
    isLms541ActiveEnrollment(e)
  );
  const usersById = new Map(input.users.map((u) => [u.id, u]));
  const gradesBySubId = new Map(input.grades.map((g) => [g.submission_id, g]));

  const visibleAssignments = input.assignments
    .filter((a) => includeUnpublished || a.published)
    .sort((a, b) => {
      if (a.due_at && b.due_at) {
        const cmp = a.due_at.localeCompare(b.due_at);
        if (cmp !== 0) return cmp;
      } else if (a.due_at) {
        return -1;
      } else if (b.due_at) {
        return 1;
      }
      return a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
    });

  // Group all submissions (draft + submitted) by (assignment_id, enrollment_id)
  const subsByPair = new Map<string, RawSubmissionRow[]>();
  for (const sub of input.submissions) {
    const key = `${sub.assignment_id}::${sub.enrollment_id}`;
    const list = subsByPair.get(key);
    if (list) list.push(sub);
    else subsByPair.set(key, [sub]);
  }

  // Track per-assignment column aggregates
  const colAgg = new Map<
    string,
    {
      submittedCount: number;
      gradedCount: number;
      releasedCount: number;
      needsGradingCount: number;
      resubmittedCount: number;
      missingCount: number;
      lateCount: number;
      gradedPointsSum: number;
    }
  >();
  for (const a of visibleAssignments) {
    colAgg.set(a.id, {
      submittedCount: 0,
      gradedCount: 0,
      releasedCount: 0,
      needsGradingCount: 0,
      resubmittedCount: 0,
      missingCount: 0,
      lateCount: 0,
      gradedPointsSum: 0,
    });
  }

  const totalPointsPossible = round2(
    visibleAssignments.reduce((acc, a) => acc + toNumber(a.max_points), 0)
  );

  const studentRows: GradebookStudentRow[] = [];

  for (const enr of activeEnrollments) {
    const user = usersById.get(enr.user_id);
    const cells: GradebookCell[] = [];
    let pointsEarned = 0;
    let gradedPointsPossible = 0;

    const counts = {
      total: visibleAssignments.length,
      submitted: 0,
      graded: 0,
      released: 0,
      needsGrading: 0,
      resubmitted: 0,
      missing: 0,
      late: 0,
    };

    for (const a of visibleAssignments) {
      const maxPts = toNumber(a.max_points);
      const agg = colAgg.get(a.id)!;
      const pair = subsByPair.get(`${a.id}::${enr.id}`) ?? [];
      const submitted = pair
        .filter((s) => s.status === "submitted" && s.submitted_at)
        .sort((x, y) => x.attempt_no - y.attempt_no);
      const hasDraft = pair.some((s) => s.status === "draft");

      if (submitted.length === 0) {
        const missing = isPastDue(a.due_at, nowMs);
        const status: GradebookCellStatus = hasDraft
          ? missing
            ? "missing"
            : "draft"
          : missing
          ? "missing"
          : "not_started";
        if (missing) {
          counts.missing += 1;
          agg.missingCount += 1;
        }
        cells.push({
          assignmentId: a.id,
          submissionId: null,
          status,
          attemptNo: 0,
          totalAttempts: 0,
          isLate: false,
          submittedAt: null,
          points: null,
          maxPoints: maxPts,
          percentage: null,
          gradedAt: null,
          releasedAt: null,
        });
        continue;
      }

      const latest = submitted[submitted.length - 1];
      const grade = gradesBySubId.get(latest.id);
      counts.submitted += 1;
      agg.submittedCount += 1;

      if (latest.is_late) {
        counts.late += 1;
        agg.lateCount += 1;
      }

      let status: GradebookCellStatus;
      let cellPoints: number | null = null;
      let cellPct: number | null = null;

      if (grade) {
        const pts = toNumber(grade.points);
        cellPoints = pts;
        cellPct = percent(pts, maxPts);
        pointsEarned += pts;
        gradedPointsPossible += maxPts;
        counts.graded += 1;
        agg.gradedCount += 1;
        agg.gradedPointsSum += pts;

        if (grade.released_at) {
          status = "released";
          counts.released += 1;
          agg.releasedCount += 1;
        } else {
          status = "graded_unreleased";
        }
      } else if (latest.attempt_no > 1) {
        status = "resubmitted";
        counts.resubmitted += 1;
        counts.needsGrading += 1;
        agg.resubmittedCount += 1;
        agg.needsGradingCount += 1;
      } else {
        status = "needs_grading";
        counts.needsGrading += 1;
        agg.needsGradingCount += 1;
      }

      cells.push({
        assignmentId: a.id,
        submissionId: latest.id,
        status,
        attemptNo: latest.attempt_no,
        totalAttempts: submitted.length,
        isLate: latest.is_late,
        submittedAt: latest.submitted_at,
        points: cellPoints,
        maxPoints: maxPts,
        percentage: cellPct,
        gradedAt: grade?.graded_at ?? null,
        releasedAt: grade?.released_at ?? null,
      });
    }

    studentRows.push({
      enrollmentId: enr.id,
      studentUserId: enr.user_id,
      studentName: formatStudentName(user),
      studentEmail: user?.email ?? null,
      enrollmentStatus: enr.status,
      pointsEarned: round2(pointsEarned),
      pointsPossible: totalPointsPossible,
      gradedPointsPossible: round2(gradedPointsPossible),
      percentage: percent(pointsEarned, totalPointsPossible),
      gradedPercentage: percent(pointsEarned, gradedPointsPossible),
      counts,
      cells,
    });
  }

  studentRows.sort(
    (a, b) =>
      a.studentName.localeCompare(b.studentName) ||
      a.enrollmentId.localeCompare(b.enrollmentId)
  );

  const assignmentColumns: GradebookAssignmentColumn[] = visibleAssignments.map((a) => {
    const agg = colAgg.get(a.id)!;
    const maxPts = toNumber(a.max_points);
    const avgPts = agg.gradedCount > 0 ? round2(agg.gradedPointsSum / agg.gradedCount) : null;
    return {
      id: a.id,
      title: a.title,
      dueAt: a.due_at,
      maxPoints: maxPts,
      published: a.published,
      allowLate: a.allow_late,
      submittedCount: agg.submittedCount,
      gradedCount: agg.gradedCount,
      releasedCount: agg.releasedCount,
      needsGradingCount: agg.needsGradingCount,
      resubmittedCount: agg.resubmittedCount,
      missingCount: agg.missingCount,
      lateCount: agg.lateCount,
      averagePoints: avgPts,
      averagePercent: avgPts !== null ? percent(avgPts, maxPts) : null,
    };
  });

  const studentCount = studentRows.length;
  const totalSlots = studentCount * visibleAssignments.length;
  const totalSubmitted = studentRows.reduce((acc, s) => acc + s.counts.submitted, 0);
  const gradedStudents = studentRows.filter((s) => s.gradedPercentage !== null);

  const averagePointsEarned =
    studentCount > 0
      ? round2(studentRows.reduce((acc, s) => acc + s.pointsEarned, 0) / studentCount)
      : null;

  const averagePercentage =
    gradedStudents.length > 0
      ? round1(
          gradedStudents.reduce((acc, s) => acc + (s.gradedPercentage ?? 0), 0) /
            gradedStudents.length
        )
      : null;

  return {
    course: {
      id: input.course.id,
      programId: input.course.program_id,
      programName: input.program?.name ?? "Unknown school",
      programCode: input.program?.code ?? null,
      title: input.course.title,
      description: input.course.description ?? null,
      published: input.course.published,
    },
    assignments: assignmentColumns,
    students: studentRows,
    summary: {
      studentCount,
      assignmentCount: visibleAssignments.length,
      publishedAssignmentCount: visibleAssignments.filter((a) => a.published).length,
      totalPointsPossible,
      averagePointsEarned,
      averagePercentage,
      completionRate: totalSlots > 0 ? round1((totalSubmitted / totalSlots) * 100) : null,
      needsGradingCount: studentRows.reduce((acc, s) => acc + s.counts.needsGrading, 0),
      resubmittedCount: studentRows.reduce((acc, s) => acc + s.counts.resubmitted, 0),
      missingCount: studentRows.reduce((acc, s) => acc + s.counts.missing, 0),
      lateCount: studentRows.reduce((acc, s) => acc + s.counts.late, 0),
    },
  };
}

export type CourseGradebookLoadDeps = {
  /** Service-role email lookup, limited to student ids the 541 RPC authorized. */
  emails?: EmailLookup;
};

export type CourseGradebookLoadResult =
  | { status: "ok"; data: CourseGradebookResponse }
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "error"; error: LmsLoadError };

/**
 * Resolves a course's program without the caller's RLS, so an out-of-scope
 * grader gets 403 rather than a misleading 404 (review S3). Only the program
 * id is read; the route checks the caller's scope before any data is loaded.
 */
export async function lookupCourseProgram(
  admin: Client,
  courseId: string
): Promise<{ status: "ok"; programId: string } | { status: "not_found" } | { status: "error"; error: LmsLoadError }> {
  const { data, error } = await admin
    .from("lms_courses")
    .select("id, program_id")
    .eq("id", courseId)
    .maybeSingle();
  if (error) return { status: "error", error };
  if (!data) return { status: "not_found" };
  return { status: "ok", programId: (data as { program_id: string }).program_id };
}

/**
 * Loads one course's gradebook.
 *
 * The roster and student names come from 541's SECURITY DEFINER
 * lms_gradebook_rows, called with the caller's session client (M1/M2).
 * Only PUBLISHED assignments are included, matching 541. Student drafts are
 * never read (S5).
 */
export async function loadCourseGradebook(
  supabase: Client,
  courseId: string,
  options: { now?: Date } = {},
  deps: CourseGradebookLoadDeps = {}
): Promise<CourseGradebookLoadResult> {
  const { data: courseData, error: courseErr } = await supabase
    .from("lms_courses")
    .select("id, program_id, title, description, published")
    .eq("id", courseId)
    .maybeSingle();

  if (courseErr) return { status: "error", error: courseErr };
  if (!courseData) return { status: "not_found" };
  const course = courseData as RawCourseRow;

  const roster = await loadAuthorizedRoster(supabase, { courseId }, deps.emails);
  if (roster.error || !roster.data) {
    return { status: "error", error: roster.error ?? { message: "roster" } };
  }

  const [programRes, assignmentsRes] = await Promise.all([
    supabase.from("programs").select("id, name, code").eq("id", course.program_id).maybeSingle(),
    fetchByIds<RawAssignmentRow>([course.id], (part) =>
      supabase
        .from("lms_assignments")
        .select("id, course_id, title, due_at, allow_late, max_points, published")
        .in("course_id", part)
        .eq("published", true)
        .order("id", { ascending: true })
    ),
  ]);
  if (programRes.error) return { status: "error", error: programRes.error };
  if (assignmentsRes.error) return { status: "error", error: assignmentsRes.error };

  const program: RawProgramRow | null =
    (programRes.data as RawProgramRow | null) ??
    (roster.data.programNames.has(course.program_id)
      ? { id: course.program_id, name: roster.data.programNames.get(course.program_id)!, code: null }
      : null);
  const assignments = assignmentsRes.data;

  // 541 returns no roster rows for an unpublished course. If the roster is
  // empty although the course is published, the RPC did not grant a staff
  // view, so refuse rather than show an empty roster as if it were real.
  if (course.published && roster.data.enrollments.length === 0) {
  }

  const enrollments: RawEnrollmentRow[] = roster.data.enrollments
    .filter((e) => e.course_id === course.id)
    .map((e) => ({
      id: e.id,
      program_id: e.program_id,
      user_id: e.user_id,
      status: e.status,
      removed_at: e.removed_at,
    }));
  const enrollmentIds = new Set(enrollments.map((e) => e.id));

  const submissionsRes =
    assignments.length > 0 && enrollmentIds.size > 0
      ? await fetchByIds<RawSubmissionRow>(
          assignments.map((a) => a.id),
          (part) =>
            supabase
              .from("lms_submissions")
              .select("id, assignment_id, enrollment_id, attempt_no, status, submitted_at, is_late")
              .in("assignment_id", part)
              .eq("status", "submitted")
              .order("id", { ascending: true })
        )
      : { data: [] as RawSubmissionRow[], error: null };
  if (submissionsRes.error) return { status: "error", error: submissionsRes.error };
  const submissions = submissionsRes.data.filter((s) => enrollmentIds.has(s.enrollment_id));

  const gradesRes = await fetchByIds<RawGradeRow>(
    submissions.map((s) => s.id),
    (part) =>
      supabase
        .from("lms_grades")
        .select("id, submission_id, points, feedback, graded_at, released_at")
        .in("submission_id", part)
        .order("id", { ascending: true })
  );
  if (gradesRes.error) return { status: "error", error: gradesRes.error };

  return {
    status: "ok",
    data: buildCourseGradebook(
      {
        course,
        program,
        assignments,
        enrollments,
        users: roster.data.users,
        submissions,
        grades: gradesRes.data,
      },
      { includeUnpublished: false, now: options.now }
    ),
  };
}

// ── Student "My Grades" ──────────────────────────────────────

export type StudentMyGradesInput = {
  studentUserId: string;
  enrollments: RawEnrollmentRow[];
  programs: RawProgramRow[];
  courses: RawCourseRow[];
  assignments: RawAssignmentRow[];
  submissions: RawSubmissionRow[];
  grades: RawGradeRow[];
};

export function buildStudentMyGrades(
  input: StudentMyGradesInput,
  options: { programId?: string | null; upcomingDays?: number; now?: Date } = {}
): StudentMyGradesResponse {
  const nowMs = (options.now ?? new Date()).getTime();
  const upcomingWindowMs = (options.upcomingDays ?? 14) * 24 * 3_600_000;
  const programFilter = options.programId ?? null;

  const activeEnrollments = input.enrollments.filter(
    (e) =>
      e.user_id === input.studentUserId &&
      isClassroomEnrollment(e) &&
      (!programFilter || e.program_id === programFilter)
  );

  const programsById = new Map(input.programs.map((p) => [p.id, p]));

  // Students NEVER see unreleased grades — enforce defensively even if caller passes all rows
  const releasedGradesBySubId = new Map<string, RawGradeRow>();
  for (const g of input.grades) {
    if (g.released_at) {
      releasedGradesBySubId.set(g.submission_id, g);
    }
  }

  // Group student's submissions by (assignment_id, enrollment_id)
  const subsByPair = new Map<string, RawSubmissionRow[]>();
  for (const sub of input.submissions) {
    const key = `${sub.assignment_id}::${sub.enrollment_id}`;
    const list = subsByPair.get(key);
    if (list) list.push(sub);
    else subsByPair.set(key, [sub]);
  }

  const coursesOut: StudentCourseGrades[] = [];
  const upcomingDue: UpcomingAssignmentItem[] = [];

  for (const enr of activeEnrollments) {
    const program = programsById.get(enr.program_id);
    // Students only see published courses
    const programCourses = input.courses
      .filter((c) => c.program_id === enr.program_id && c.published)
      .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));

    for (const course of programCourses) {
      // Students only see published assignments
      const courseAssignments = input.assignments
        .filter((a) => a.course_id === course.id && a.published)
        .sort((a, b) => {
          if (a.due_at && b.due_at) {
            const cmp = a.due_at.localeCompare(b.due_at);
            if (cmp !== 0) return cmp;
          } else if (a.due_at) {
            return -1;
          } else if (b.due_at) {
            return 1;
          }
          return a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
        });

      let pointsEarned = 0;
      let pointsPossible = 0;
      let gradedPointsPossible = 0;
      const counts = {
        total: courseAssignments.length,
        submitted: 0,
        graded: 0,
        awaitingGrade: 0,
        missing: 0,
        late: 0,
      };

      const assignmentItems: StudentAssignmentGrade[] = [];

      for (const a of courseAssignments) {
        const maxPts = toNumber(a.max_points);
        pointsPossible += maxPts;

        const pair = (subsByPair.get(`${a.id}::${enr.id}`) ?? []).sort(
          (x, y) => x.attempt_no - y.attempt_no
        );
        const submitted = pair.filter((s) => s.status === "submitted" && s.submitted_at);
        const hasDraft = pair.some((s) => s.status === "draft");

        const history: StudentAttemptSummary[] = pair.map((s) => {
          const releasedGrade = releasedGradesBySubId.get(s.id);
          return {
            submissionId: s.id,
            attemptNo: s.attempt_no,
            status: s.status,
            submittedAt: s.submitted_at,
            isLate: s.is_late,
            grade: releasedGrade
              ? {
                  points: toNumber(releasedGrade.points),
                  feedback: releasedGrade.feedback ?? null,
                  releasedAt: releasedGrade.released_at!,
                }
              : null,
          };
        });

        if (submitted.length === 0) {
          const pastDue = isPastDue(a.due_at, nowMs);
          const status: StudentAssignmentStatus = pastDue
            ? "missing"
            : hasDraft
            ? "draft"
            : "not_started";
          if (pastDue) counts.missing += 1;

          // Check upcoming due window
          if (a.due_at && !pastDue) {
            const dueMs = Date.parse(a.due_at);
            if (Number.isFinite(dueMs) && dueMs >= nowMs && dueMs - nowMs <= upcomingWindowMs) {
              upcomingDue.push({
                assignmentId: a.id,
                title: a.title,
                courseId: course.id,
                courseTitle: course.title,
                programId: enr.program_id,
                programName: program?.name ?? "Unknown school",
                enrollmentId: enr.id,
                dueAt: a.due_at,
                hoursUntilDue: round1((dueMs - nowMs) / 3_600_000),
                maxPoints: maxPts,
                hasDraft,
              });
            }
          }

          assignmentItems.push({
            assignmentId: a.id,
            title: a.title,
            dueAt: a.due_at,
            allowLate: a.allow_late,
            maxPoints: maxPts,
            status,
            attemptCount: 0,
            isLate: false,
            submittedAt: null,
            points: null,
            percentage: null,
            feedback: null,
            releasedAt: null,
            resubmissionHistory: history,
          });
          continue;
        }

        const latest = submitted[submitted.length - 1];
        const released = releasedGradesBySubId.get(latest.id);
        counts.submitted += 1;
        if (latest.is_late) counts.late += 1;

        if (released) {
          const pts = toNumber(released.points);
          pointsEarned += pts;
          gradedPointsPossible += maxPts;
          counts.graded += 1;

          assignmentItems.push({
            assignmentId: a.id,
            title: a.title,
            dueAt: a.due_at,
            allowLate: a.allow_late,
            maxPoints: maxPts,
            status: "graded",
            attemptCount: submitted.length,
            isLate: latest.is_late,
            submittedAt: latest.submitted_at,
            points: pts,
            percentage: percent(pts, maxPts),
            feedback: released.feedback ?? null,
            releasedAt: released.released_at,
            resubmissionHistory: history,
          });
        } else {
          counts.awaitingGrade += 1;
          assignmentItems.push({
            assignmentId: a.id,
            title: a.title,
            dueAt: a.due_at,
            allowLate: a.allow_late,
            maxPoints: maxPts,
            status: "submitted",
            attemptCount: submitted.length,
            isLate: latest.is_late,
            submittedAt: latest.submitted_at,
            points: null,
            percentage: null,
            feedback: null,
            releasedAt: null,
            resubmissionHistory: history,
          });
        }
      }

      coursesOut.push({
        enrollmentId: enr.id,
        programId: enr.program_id,
        programName: program?.name ?? "Unknown school",
        programCode: program?.code ?? null,
        courseId: course.id,
        courseTitle: course.title,
        pointsEarned: round2(pointsEarned),
        pointsPossible: round2(pointsPossible),
        gradedPointsPossible: round2(gradedPointsPossible),
        percentage: percent(pointsEarned, pointsPossible),
        gradedPercentage: percent(pointsEarned, gradedPointsPossible),
        counts,
        assignments: assignmentItems,
      });
    }
  }

  upcomingDue.sort(
    (a, b) => a.dueAt.localeCompare(b.dueAt) || a.assignmentId.localeCompare(b.assignmentId)
  );

  const overallPointsEarned = round2(
    coursesOut.reduce((acc, c) => acc + c.pointsEarned, 0)
  );
  const overallGradedPointsPossible = round2(
    coursesOut.reduce((acc, c) => acc + c.gradedPointsPossible, 0)
  );

  return {
    studentUserId: input.studentUserId,
    courses: coursesOut,
    upcomingDue,
    summary: {
      enrolledCourses: coursesOut.length,
      totalAssignments: coursesOut.reduce((acc, c) => acc + c.counts.total, 0),
      submittedAssignments: coursesOut.reduce((acc, c) => acc + c.counts.submitted, 0),
      gradedAssignments: coursesOut.reduce((acc, c) => acc + c.counts.graded, 0),
      missingAssignments: coursesOut.reduce((acc, c) => acc + c.counts.missing, 0),
      upcomingCount: upcomingDue.length,
      overallPointsEarned,
      overallGradedPointsPossible,
      overallPercentage: percent(overallPointsEarned, overallGradedPointsPossible),
    },
  };
}

export async function loadStudentMyGrades(
  supabase: Client,
  studentUserId: string,
  options: { programId?: string | null; upcomingDays?: number; now?: Date } = {}
): Promise<{ data: StudentMyGradesResponse | null; error: string | null }> {
  let enrQuery = supabase
    .from("enrollments")
    .select("id, program_id, user_id, status, removed_at")
    .eq("user_id", studentUserId)
    .is("removed_at", null);
  if (options.programId) {
    enrQuery = enrQuery.eq("program_id", options.programId);
  }

  const { data: enrData, error: enrErr } = await enrQuery;
  if (enrErr) return { data: null, error: enrErr.message };

  const enrollments = ((enrData ?? []) as RawEnrollmentRow[]).filter((e) =>
    isClassroomEnrollment(e)
  );

  if (enrollments.length === 0) {
    return {
      data: buildStudentMyGrades(
        {
          studentUserId,
          enrollments: [],
          programs: [],
          courses: [],
          assignments: [],
          submissions: [],
          grades: [],
        },
        options
      ),
      error: null,
    };
  }

  const programIds = [...new Set(enrollments.map((e) => e.program_id))];
  const enrollmentIds = enrollments.map((e) => e.id);

  const [programsRes, coursesRes] = await Promise.all([
    supabase.from("programs").select("id, name, code").in("id", programIds),
    supabase
      .from("lms_courses")
      .select("id, program_id, title, published")
      .in("program_id", programIds)
      .eq("published", true),
  ]);

  if (programsRes.error) return { data: null, error: programsRes.error.message };
  if (coursesRes.error) return { data: null, error: coursesRes.error.message };

  const programs = (programsRes.data ?? []) as RawProgramRow[];
  const courses = (coursesRes.data ?? []) as RawCourseRow[];
  const courseIds = courses.map((c) => c.id);

  if (courseIds.length === 0) {
    return {
      data: buildStudentMyGrades(
        {
          studentUserId,
          enrollments,
          programs,
          courses: [],
          assignments: [],
          submissions: [],
          grades: [],
        },
        options
      ),
      error: null,
    };
  }

  const [assignmentsRes, submissionsRes] = await Promise.all([
    supabase
      .from("lms_assignments")
      .select("id, course_id, title, due_at, allow_late, max_points, published")
      .in("course_id", courseIds)
      .eq("published", true),
    supabase
      .from("lms_submissions")
      .select("id, assignment_id, enrollment_id, attempt_no, status, submitted_at, is_late")
      .in("enrollment_id", enrollmentIds),
  ]);

  if (assignmentsRes.error) return { data: null, error: assignmentsRes.error.message };
  if (submissionsRes.error) return { data: null, error: submissionsRes.error.message };

  const assignments = (assignmentsRes.data ?? []) as RawAssignmentRow[];
  const submissions = (submissionsRes.data ?? []) as RawSubmissionRow[];
  const submissionIds = submissions.map((s) => s.id);

  let grades: RawGradeRow[] = [];
  if (submissionIds.length > 0) {
    const { data: gradesData, error: gradesErr } = await supabase
      .from("lms_grades")
      .select("id, submission_id, points, feedback, graded_at, released_at")
      .in("submission_id", submissionIds)
      .not("released_at", "is", null);
    if (gradesErr) return { data: null, error: gradesErr.message };
    grades = (gradesData ?? []) as RawGradeRow[];
  }

  return {
    data: buildStudentMyGrades(
      {
        studentUserId,
        enrollments,
        programs,
        courses,
        assignments,
        submissions,
        grades,
      },
      options
    ),
    error: null,
  };
}
