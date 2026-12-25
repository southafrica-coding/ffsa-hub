import {
  currentAttempt,
  gradingStatus,
  isPastDue,
  studentName,
  type LmsAssignment,
  type LmsGrade,
  type LmsSubmission,
} from "@/lib/schools/lms-assignments";
import {
  buildGradebook,
  sortGradingQueue,
  type GradebookAssignment,
  type GradebookCell,
  type GradebookStudent,
  type GradebookStudentRow,
  type GradebookSummary,
  type GradingQueueItem,
} from "@/lib/schools/lms-wave-a";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

const EXCLUDED_PROGRAM_STATUSES = new Set(["archived", "cancelled", "draft"]);

function isActiveTrainingProgram(program: { status?: string | null }): boolean {
  const s = (program.status ?? "active").trim().toLowerCase();
  return !EXCLUDED_PROGRAM_STATUSES.has(s);
}

/** Row returned by migration 541's public.lms_needs_grading_rows(p_program_id, p_course_id). */
export interface LmsNeedsGradingRpcRow {
  submission_id: string;
  program_id: string;
  program_name: string;
  course_id: string;
  course_title: string;
  assignment_id: string;
  assignment_title: string;
  due_at: string | null;
  max_points: number | string;
  enrollment_id: string;
  student_user_id: string;
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
  attempt_no: number;
  is_resubmission: boolean;
  submitted_at: string | null;
  is_late: boolean;
  waiting_seconds: number | null;
}

/** Row returned by migration 541's public.lms_gradebook_rows(p_program_id, p_course_id). */
export interface LmsGradebookRpcRow {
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
  total_assignments: number;
  submitted_count: number;
  graded_count: number;
  late_count: number;
  missing_count: number;
  earned_points: number | string;
  possible_points: number | string;
  percentage: number | string | null;
}

export interface TrainingSchoolCourseLink {
  id: string;
  title: string;
  published: boolean;
}

export interface TrainingSchoolClassroomSummary {
  programId: string;
  programName: string;
  programCode: string;
  status: string;
  courseCount: number;
  /** Courses in this school, for links into the course builder, quizzes and progress. */
  courses: TrainingSchoolCourseLink[];
  assignmentCount: number;
  studentCount: number;
  needsGradingCount: number;
  heldDraftCount: number;
  lateCount: number;
  missingCount: number;
}

export interface TrainingLmsOverview {
  schools: TrainingSchoolClassroomSummary[];
  queue: GradingQueueItem[];
  totals: {
    activeSchools: number;
    needsGrading: number;
    heldDrafts: number;
    late: number;
    missing: number;
    assignments: number;
  };
  loadError: string | null;
}

export interface ProgramGradebookData {
  program: { id: string; name: string; code: string };
  assignments: GradebookAssignment[];
  rows: GradebookStudentRow[];
  summary: GradebookSummary;
  loadError: string | null;
}

/**
 * Loads cross-school Classroom / LMS summaries and the Needs Grading queue
 * for Training staff and school graders.
 *
 * Uses migration 541 RPCs (`lms_needs_grading_rows` and `lms_gradebook_rows`)
 * so all active Training department members and school graders see cross-school
 * data. Falls back cleanly to migration 310's `lms_grading_roster({ target_program_id })`
 * if 541 is not yet applied.
 */
export async function loadTrainingLmsOverview(
  supabase: Client,
  now: Date = new Date()
): Promise<TrainingLmsOverview> {
  const empty: TrainingLmsOverview = {
    schools: [],
    queue: [],
    totals: { activeSchools: 0, needsGrading: 0, heldDrafts: 0, late: 0, missing: 0, assignments: 0 },
    loadError: null,
  };

  const { data: rawPrograms, error: progErr } = await supabase
    .from("programs")
    .select("id, name, code, status")
    .order("created_at", { ascending: false });

  if (progErr || !Array.isArray(rawPrograms) || rawPrograms.length === 0) {
    return progErr
      ? { ...empty, loadError: "Could not load school classrooms right now. Please refresh and try again." }
      : empty;
  }

  // S6: exclude archived / cancelled / draft programs from Training LMS views.
  const programs = (rawPrograms as Array<{ id: string; name: string; code: string; status: string }>).filter(
    isActiveTrainingProgram
  );
  if (programs.length === 0) return empty;

  const programIds = programs.map((p) => p.id);
  const programById = new Map(programs.map((p) => [p.id, p]));

  const [coursesRes, assignmentsRes, needsGradingRpc, gradebookRpc] = await Promise.all([
    supabase
      .from("lms_courses")
      .select("id, program_id, title, published")
      .in("program_id", programIds),
    supabase
      .from("lms_assignments")
      .select("id, course_id, title, max_points, due_at, published")
      .eq("published", true),
    supabase.rpc("lms_needs_grading_rows", { p_program_id: null, p_course_id: null }),
    supabase.rpc("lms_gradebook_rows", { p_program_id: null, p_course_id: null }),
  ]);

  const courses: Array<{ id: string; program_id: string; title: string; published: boolean }> =
    coursesRes.error || !Array.isArray(coursesRes.data) ? [] : coursesRes.data;
  const courseById = new Map(courses.map((c) => [c.id, c]));

  const assignments: Array<Pick<LmsAssignment, "id" | "course_id" | "title" | "max_points" | "due_at" | "published">> =
    assignmentsRes.error || !Array.isArray(assignmentsRes.data)
      ? []
      : assignmentsRes.data.filter((a: { course_id: string }) => courseById.has(a.course_id));

  // Preferred path: migration 541 RPCs (authorizes both Training department staff & school graders).
  if (!needsGradingRpc.error && Array.isArray(needsGradingRpc.data) && !gradebookRpc.error && Array.isArray(gradebookRpc.data)) {
    const rpcQueueRows = (needsGradingRpc.data as LmsNeedsGradingRpcRow[]).filter((r) =>
      programById.has(r.program_id)
    );
    const rpcGradebookRows = (gradebookRpc.data as LmsGradebookRpcRow[]).filter(
      (r) => r.viewer_role === "staff" && programById.has(r.program_id)
    );

    const queueItems: GradingQueueItem[] = rpcQueueRows.map((row) => {
      const prog = programById.get(row.program_id);
      return {
        programId: row.program_id,
        programName: prog?.name ?? row.program_name,
        programCode: prog?.code ?? "",
        assignmentId: row.assignment_id,
        assignmentTitle: row.assignment_title,
        maxPoints: Number(row.max_points),
        dueAt: row.due_at,
        enrollmentId: row.enrollment_id,
        studentName: studentName({
          first_name: row.first_name ?? null,
          last_name: row.last_name ?? null,
          preferred_name: row.preferred_name ?? null,
        }),
        submissionId: row.submission_id,
        attemptNo: Number(row.attempt_no),
        submittedAt: row.submitted_at,
        isLate: Boolean(row.is_late),
        hasPriorGrade: Boolean(row.is_resubmission),
        queueStatus: row.is_resubmission ? "resubmitted" : "needs_grading",
        draftPoints: null,
      };
    });

    const sortedQueue = sortGradingQueue(queueItems);

    const schools: TrainingSchoolClassroomSummary[] = programs.map((prog) => {
      const progCourses = courses.filter((c) => c.program_id === prog.id);
      const progCourseIds = new Set(progCourses.map((c) => c.id));
      const progAssignments = assignments.filter((a) => progCourseIds.has(a.course_id));
      const gbRows = rpcGradebookRows.filter((r) => r.program_id === prog.id);
      const uniqueStudents = new Set(gbRows.map((r) => r.enrollment_id));
      const needsGradingCount = sortedQueue.filter((q) => q.programId === prog.id).length;
      const lateCount = gbRows.reduce((sum, r) => sum + Number(r.late_count ?? 0), 0);
      const missingCount = gbRows.reduce((sum, r) => sum + Number(r.missing_count ?? 0), 0);

      return {
        programId: prog.id,
        programName: prog.name,
        programCode: prog.code,
        status: prog.status,
        courseCount: progCourses.length,
        courses: progCourses.map((c) => ({ id: c.id, title: c.title, published: c.published })),
        assignmentCount: progAssignments.length,
        studentCount: uniqueStudents.size,
        needsGradingCount,
        heldDraftCount: 0,
        lateCount,
        missingCount,
      };
    });

    return {
      schools,
      queue: sortedQueue,
      totals: {
        activeSchools: schools.length,
        needsGrading: sortedQueue.length,
        heldDrafts: 0,
        late: schools.reduce((sum, s) => sum + s.lateCount, 0),
        missing: schools.reduce((sum, s) => sum + s.missingCount, 0),
        assignments: assignments.length,
      },
      loadError: null,
    };
  }

  // Fallback path (pre-541): use migration 310's lms_grading_roster({ target_program_id }).
  const assignmentIds = assignments.map((a) => a.id);
  let submissions: Array<
    Pick<LmsSubmission, "id" | "assignment_id" | "enrollment_id" | "attempt_no" | "status" | "submitted_at" | "is_late"> & {
      lms_grades?: Array<Pick<LmsGrade, "id" | "points" | "released_at">> | Pick<LmsGrade, "id" | "points" | "released_at"> | null;
    }
  > = [];

  if (assignmentIds.length > 0) {
    const subRes = await supabase
      .from("lms_submissions")
      .select("id, assignment_id, enrollment_id, attempt_no, status, submitted_at, is_late, lms_grades(id, points, released_at)")
      .in("assignment_id", assignmentIds)
      .eq("status", "submitted");
    if (!subRes.error && Array.isArray(subRes.data)) {
      submissions = subRes.data;
    }
  }

  const rosterByProgram = new Map<string, Array<{ enrollment_id: string; name: string }>>();
  let rosterErrorCount = 0;
  await Promise.all(
    programs.map(async (p) => {
      const { data, error } = await supabase.rpc("lms_grading_roster", { target_program_id: p.id });
      if (!error && Array.isArray(data)) {
        rosterByProgram.set(
          p.id,
          data.map((r: { enrollment_id: string; first_name?: string | null; last_name?: string | null; preferred_name?: string | null }) => ({
            enrollment_id: r.enrollment_id,
            name: studentName({
              first_name: r.first_name ?? null,
              last_name: r.last_name ?? null,
              preferred_name: r.preferred_name ?? null,
            }),
          }))
        );
      } else {
        if (error) rosterErrorCount += 1;
        rosterByProgram.set(p.id, []);
      }
    })
  );

  const subsByPair = new Map<string, typeof submissions>();
  for (const s of submissions) {
    const key = `${s.assignment_id}:${s.enrollment_id}`;
    const list = subsByPair.get(key) ?? [];
    list.push(s);
    subsByPair.set(key, list);
  }

  const queueItems: GradingQueueItem[] = [];
  const schools: TrainingSchoolClassroomSummary[] = [];

  for (const prog of programs) {
    const progCourses = courses.filter((c) => c.program_id === prog.id);
    const progCourseIds = new Set(progCourses.map((c) => c.id));
    const progAssignments = assignments.filter((a) => progCourseIds.has(a.course_id));
    const roster = rosterByProgram.get(prog.id) ?? [];

    let needsGradingCount = 0;
    let heldDraftCount = 0;
    let lateCount = 0;
    let missingCount = 0;

    for (const asg of progAssignments) {
      const pastDue = isPastDue(asg.due_at, now);
      for (const student of roster) {
        const attempts = subsByPair.get(`${asg.id}:${student.enrollment_id}`) ?? [];
        const latest = currentAttempt(attempts);
        const rawGrade = latest?.lms_grades;
        const grade = Array.isArray(rawGrade) ? (rawGrade[0] ?? null) : (rawGrade ?? null);
        const status = gradingStatus(latest, grade);

        if (status === "missing") {
          // S5: only count as missing once the due date has passed.
          if (pastDue) missingCount += 1;
          continue;
        }
        if (latest?.is_late) {
          lateCount += 1;
        }
        if (latest && status === "graded") {
          // S7: held drafts are tracked separately from ungraded Needs Grading count.
          heldDraftCount += 1;
          queueItems.push({
            programId: prog.id,
            programName: prog.name,
            programCode: prog.code,
            assignmentId: asg.id,
            assignmentTitle: asg.title,
            maxPoints: Number(asg.max_points),
            dueAt: asg.due_at,
            enrollmentId: student.enrollment_id,
            studentName: student.name,
            submissionId: latest.id,
            attemptNo: latest.attempt_no,
            submittedAt: latest.submitted_at,
            isLate: latest.is_late,
            hasPriorGrade: false,
            queueStatus: "draft_grade",
            draftPoints: grade ? Number(grade.points) : null,
          });
        } else if (latest && (status === "submitted" || status === "late")) {
          const hasPriorGrade = attempts.some((a) => {
            if (a.id === latest.id) return false;
            const g = Array.isArray(a.lms_grades) ? a.lms_grades[0] : a.lms_grades;
            return Boolean(g);
          });
          needsGradingCount += 1;
          queueItems.push({
            programId: prog.id,
            programName: prog.name,
            programCode: prog.code,
            assignmentId: asg.id,
            assignmentTitle: asg.title,
            maxPoints: Number(asg.max_points),
            dueAt: asg.due_at,
            enrollmentId: student.enrollment_id,
            studentName: student.name,
            submissionId: latest.id,
            attemptNo: latest.attempt_no,
            submittedAt: latest.submitted_at,
            isLate: latest.is_late,
            hasPriorGrade,
            queueStatus: hasPriorGrade || latest.attempt_no > 1 ? "resubmitted" : "needs_grading",
            draftPoints: null,
          });
        }
      }
    }

    schools.push({
      programId: prog.id,
      programName: prog.name,
      programCode: prog.code,
      status: prog.status,
      courseCount: progCourses.length,
      courses: progCourses.map((c) => ({ id: c.id, title: c.title, published: c.published })),
      assignmentCount: progAssignments.length,
      studentCount: roster.length,
      needsGradingCount,
      heldDraftCount,
      lateCount,
      missingCount,
    });
  }

  const sortedQueue = sortGradingQueue(queueItems);
  const needsGradingTotal = schools.reduce((sum, s) => sum + s.needsGradingCount, 0);
  const heldDraftsTotal = schools.reduce((sum, s) => sum + s.heldDraftCount, 0);

  return {
    schools,
    queue: sortedQueue,
    totals: {
      activeSchools: schools.length,
      needsGrading: needsGradingTotal,
      heldDrafts: heldDraftsTotal,
      late: schools.reduce((sum, s) => sum + s.lateCount, 0),
      missing: schools.reduce((sum, s) => sum + s.missingCount, 0),
      assignments: assignments.length,
    },
    loadError:
      rosterErrorCount > 0 && rosterErrorCount === programs.length
        ? "Could not load student rosters for grading. Please refresh or check your Training access."
        : null,
  };
}

/**
 * Loads a single school's Gradebook matrix (students × published assignments).
 * Uses migration 541's `lms_gradebook_rows` first so Training staff and school graders
 * both see the full roster, falling back to `lms_grading_roster({ target_program_id })`.
 */
export async function loadProgramGradebook(
  supabase: Client,
  programId: string,
  now: Date = new Date()
): Promise<ProgramGradebookData | null> {
  const { data: program, error: progErr } = await supabase
    .from("programs")
    .select("id, name, code, status")
    .eq("id", programId)
    .single();

  if (progErr || !program || !isActiveTrainingProgram(program)) return null;

  const [coursesRes, gradebookRpc] = await Promise.all([
    supabase
      .from("lms_courses")
      .select("id, title")
      .eq("program_id", programId)
      .order("sort_order", { ascending: true }),
    supabase.rpc("lms_gradebook_rows", { p_program_id: programId, p_course_id: null }),
  ]);

  const courses: Array<{ id: string; title: string }> =
    coursesRes.error || !Array.isArray(coursesRes.data) ? [] : coursesRes.data;
  const courseTitleById = new Map(courses.map((c) => [c.id, c.title]));
  const courseIds = courses.map((c) => c.id);

  let students: GradebookStudent[] = [];
  let loadError: string | null = null;

  if (!gradebookRpc.error && Array.isArray(gradebookRpc.data)) {
    const seen = new Map<string, GradebookStudent>();
    for (const row of gradebookRpc.data as LmsGradebookRpcRow[]) {
      if (row.viewer_role !== "staff") continue;
      if (!seen.has(row.enrollment_id)) {
        seen.set(row.enrollment_id, {
          enrollmentId: row.enrollment_id,
          name: studentName({
            first_name: row.first_name ?? null,
            last_name: row.last_name ?? null,
            preferred_name: row.preferred_name ?? null,
          }),
        });
      }
    }
    students = [...seen.values()];
  } else {
    const rosterRes = await supabase.rpc("lms_grading_roster", { target_program_id: programId });
    if (rosterRes.error) {
      loadError = "Could not load the student roster for this gradebook. Please try again.";
    } else if (Array.isArray(rosterRes.data)) {
      students = rosterRes.data.map(
        (r: { enrollment_id: string; first_name?: string | null; last_name?: string | null; preferred_name?: string | null }) => ({
          enrollmentId: r.enrollment_id,
          name: studentName({
            first_name: r.first_name ?? null,
            last_name: r.last_name ?? null,
            preferred_name: r.preferred_name ?? null,
          }),
        })
      );
    }
  }

  let rawAssignments: Array<Pick<LmsAssignment, "id" | "course_id" | "title" | "max_points" | "due_at">> = [];
  if (courseIds.length > 0) {
    const asgRes = await supabase
      .from("lms_assignments")
      .select("id, course_id, title, max_points, due_at")
      .in("course_id", courseIds)
      .eq("published", true)
      .order("due_at", { ascending: true, nullsFirst: false });
    if (!asgRes.error && Array.isArray(asgRes.data)) {
      rawAssignments = asgRes.data;
    }
  }

  const assignments: GradebookAssignment[] = rawAssignments.map((a) => ({
    id: a.id,
    title: a.title,
    maxPoints: Number(a.max_points),
    dueAt: a.due_at,
    courseTitle: courseTitleById.get(a.course_id) ?? "Classroom",
  }));

  const assignmentIds = assignments.map((a) => a.id);
  const cellList: GradebookCell[] = [];

  if (assignmentIds.length > 0 && students.length > 0) {
    const subRes = await supabase
      .from("lms_submissions")
      .select("id, assignment_id, enrollment_id, attempt_no, status, is_late, lms_grades(points, released_at)")
      .in("assignment_id", assignmentIds)
      .eq("status", "submitted");

    const subs: Array<
      Pick<LmsSubmission, "id" | "assignment_id" | "enrollment_id" | "attempt_no" | "status" | "is_late"> & {
        lms_grades?: Array<Pick<LmsGrade, "points" | "released_at">> | Pick<LmsGrade, "points" | "released_at"> | null;
      }
    > = subRes.error || !Array.isArray(subRes.data) ? [] : subRes.data;

    const byPair = new Map<string, typeof subs>();
    for (const s of subs) {
      const key = `${s.assignment_id}:${s.enrollment_id}`;
      const list = byPair.get(key) ?? [];
      list.push(s);
      byPair.set(key, list);
    }

    for (const asg of assignments) {
      for (const st of students) {
        const attempts = byPair.get(`${asg.id}:${st.enrollmentId}`) ?? [];
        const latest = currentAttempt(attempts);
        if (!latest) continue;
        const rawGrade = latest.lms_grades;
        const grade = Array.isArray(rawGrade) ? (rawGrade[0] ?? null) : (rawGrade ?? null);
        cellList.push({
          assignmentId: asg.id,
          enrollmentId: st.enrollmentId,
          status: gradingStatus(latest, grade),
          points: grade ? Number(grade.points) : null,
          releasedAt: grade?.released_at ?? null,
          attemptNo: latest.attempt_no,
          isLate: Boolean(latest.is_late),
          submissionId: latest.id,
        });
      }
    }
  }

  const { rows, summary } = buildGradebook(students, assignments, cellList, now);
  return {
    program: { id: program.id, name: program.name, code: program.code },
    assignments,
    rows,
    summary,
    loadError,
  };
}
