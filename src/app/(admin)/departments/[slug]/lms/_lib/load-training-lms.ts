import {
  currentAttempt,
  gradingStatus,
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

export interface TrainingSchoolClassroomSummary {
  programId: string;
  programName: string;
  programCode: string;
  status: string;
  courseCount: number;
  assignmentCount: number;
  studentCount: number;
  needsGradingCount: number;
  lateCount: number;
  missingCount: number;
}

export interface TrainingLmsOverview {
  schools: TrainingSchoolClassroomSummary[];
  queue: GradingQueueItem[];
  totals: {
    activeSchools: number;
    needsGrading: number;
    late: number;
    missing: number;
    assignments: number;
  };
}

export interface ProgramGradebookData {
  program: { id: string; name: string; code: string };
  assignments: GradebookAssignment[];
  rows: GradebookStudentRow[];
  summary: GradebookSummary;
}

/**
 * Loads cross-school Classroom / LMS summaries and the Needs Grading queue
 * for Training staff using the viewer's session client (RLS enforced).
 * Fails softly with empty arrays if LMS tables are not yet populated or accessible.
 */
export async function loadTrainingLmsOverview(supabase: Client): Promise<TrainingLmsOverview> {
  const empty: TrainingLmsOverview = {
    schools: [],
    queue: [],
    totals: { activeSchools: 0, needsGrading: 0, late: 0, missing: 0, assignments: 0 },
  };

  const { data: programs, error: progErr } = await supabase
    .from("programs")
    .select("id, name, code, status")
    .order("created_at", { ascending: false });

  if (progErr || !Array.isArray(programs) || programs.length === 0) {
    return empty;
  }

  const programIds = programs.map((p: { id: string }) => p.id);

  const [coursesRes, assignmentsRes] = await Promise.all([
    supabase
      .from("lms_courses")
      .select("id, program_id, title, published")
      .in("program_id", programIds),
    supabase
      .from("lms_assignments")
      .select("id, course_id, title, max_points, due_at, published")
      .eq("published", true),
  ]);

  const courses: Array<{ id: string; program_id: string; title: string; published: boolean }> =
    coursesRes.error || !Array.isArray(coursesRes.data) ? [] : coursesRes.data;
  const courseById = new Map(courses.map((c) => [c.id, c]));

  const assignments: Array<Pick<LmsAssignment, "id" | "course_id" | "title" | "max_points" | "due_at" | "published">> =
    assignmentsRes.error || !Array.isArray(assignmentsRes.data)
      ? []
      : assignmentsRes.data.filter((a: { course_id: string }) => courseById.has(a.course_id));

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

  // Load grading roster per program via existing RPC (lms_grading_roster).
  const rosterByProgram = new Map<string, Array<{ enrollment_id: string; name: string }>>();
  await Promise.all(
    programs.map(async (p: { id: string }) => {
      const { data, error } = await supabase.rpc("lms_grading_roster", { p_program_id: p.id });
      if (!error && Array.isArray(data)) {
        rosterByProgram.set(
          p.id,
          data.map((r: { enrollment_id: string; first_name?: string | null; last_name?: string | null; preferred_name?: string | null }) => ({
            enrollment_id: r.enrollment_id,
            name: studentName({ first_name: r.first_name ?? null, last_name: r.last_name ?? null, preferred_name: r.preferred_name ?? null }),
          }))
        );
      } else {
        rosterByProgram.set(p.id, []);
      }
    })
  );

  // Group submissions by assignmentId + enrollmentId.
  const subsByPair = new Map<string, typeof submissions>();
  for (const s of submissions) {
    const key = `${s.assignment_id}:${s.enrollment_id}`;
    const list = subsByPair.get(key) ?? [];
    list.push(s);
    subsByPair.set(key, list);
  }

  const queueItems: GradingQueueItem[] = [];
  const schools: TrainingSchoolClassroomSummary[] = [];

  for (const prog of programs as Array<{ id: string; name: string; code: string; status: string }>) {
    const progCourses = courses.filter((c) => c.program_id === prog.id);
    const progCourseIds = new Set(progCourses.map((c) => c.id));
    const progAssignments = assignments.filter((a) => progCourseIds.has(a.course_id));
    const roster = rosterByProgram.get(prog.id) ?? [];

    let needsGradingCount = 0;
    let lateCount = 0;
    let missingCount = 0;

    for (const asg of progAssignments) {
      for (const student of roster) {
        const attempts = subsByPair.get(`${asg.id}:${student.enrollment_id}`) ?? [];
        const latest = currentAttempt(attempts);
        const rawGrade = latest?.lms_grades;
        const grade = Array.isArray(rawGrade) ? (rawGrade[0] ?? null) : (rawGrade ?? null);
        const status = gradingStatus(latest, grade);

        if (status === "missing") {
          missingCount += 1;
          continue;
        }
        if (latest?.is_late) {
          lateCount += 1;
        }
        if (latest && (status === "submitted" || status === "late" || status === "graded")) {
          const hasPriorGrade = attempts.some((a) => {
            if (a.id === latest.id) return false;
            const g = Array.isArray(a.lms_grades) ? a.lms_grades[0] : a.lms_grades;
            return Boolean(g);
          });
          const queueStatus =
            status === "graded"
              ? "draft_grade"
              : hasPriorGrade || latest.attempt_no > 1
                ? "resubmitted"
                : "needs_grading";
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
            queueStatus,
            draftPoints: grade ? Number(grade.points) : null,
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
      assignmentCount: progAssignments.length,
      studentCount: roster.length,
      needsGradingCount,
      lateCount,
      missingCount,
    });
  }

  const sortedQueue = sortGradingQueue(queueItems);
  const totals = {
    activeSchools: schools.filter((s) => s.status === "active" || s.courseCount > 0).length || schools.length,
    needsGrading: sortedQueue.length,
    late: schools.reduce((sum, s) => sum + s.lateCount, 0),
    missing: schools.reduce((sum, s) => sum + s.missingCount, 0),
    assignments: assignments.length,
  };

  return { schools, queue: sortedQueue, totals };
}

/**
 * Loads a single school's Gradebook matrix (students × published assignments).
 */
export async function loadProgramGradebook(
  supabase: Client,
  programId: string
): Promise<ProgramGradebookData | null> {
  const { data: program, error: progErr } = await supabase
    .from("programs")
    .select("id, name, code")
    .eq("id", programId)
    .single();

  if (progErr || !program) return null;

  const [coursesRes, rosterRes] = await Promise.all([
    supabase
      .from("lms_courses")
      .select("id, title")
      .eq("program_id", programId)
      .order("sort_order", { ascending: true }),
    supabase.rpc("lms_grading_roster", { p_program_id: programId }),
  ]);

  const courses: Array<{ id: string; title: string }> =
    coursesRes.error || !Array.isArray(coursesRes.data) ? [] : coursesRes.data;
  const courseTitleById = new Map(courses.map((c) => [c.id, c.title]));
  const courseIds = courses.map((c) => c.id);

  const students: GradebookStudent[] =
    rosterRes.error || !Array.isArray(rosterRes.data)
      ? []
      : rosterRes.data.map(
          (r: { enrollment_id: string; first_name?: string | null; last_name?: string | null; preferred_name?: string | null }) => ({
            enrollmentId: r.enrollment_id,
            name: studentName({ first_name: r.first_name ?? null, last_name: r.last_name ?? null, preferred_name: r.preferred_name ?? null }),
          })
        );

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

  const { rows, summary } = buildGradebook(students, assignments, cellList);
  return { program, assignments, rows, summary };
}
