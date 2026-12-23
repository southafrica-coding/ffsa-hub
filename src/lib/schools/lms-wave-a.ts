// Training Department LMS — Wave A pure types & helpers.
// Safe to import in client components, server components, and unit tests.

import type { LmsCourseTree, LmsLesson } from "@/lib/schools/lms-content";
import {
  isPastDue,
  type GradingStatus,
  type StudentAssignmentItem,
} from "@/lib/schools/lms-assignments";

// ── Friendly error mapping (never expose raw server errors) ──

const ERROR_MESSAGES: Readonly<Record<string, string>> = {
  grade_changed:
    "Someone else updated this grade while you were editing. We reloaded the latest version.",
  late_not_allowed: "Late submissions are closed for this assignment.",
  own_work: "You cannot grade your own submission.",
  preview_writes_disabled: "Changes are turned off in preview mode.",
  not_found: "We could not find that item. It may have been removed.",
  forbidden: "You do not have access to grade or view this item.",
  unauthorized: "Please sign in again to continue.",
  service_unavailable: "Classroom grading is temporarily unavailable. Please try again in a moment.",
};

// Safe user-facing validation messages returned by validateGradeInput / validatePoints.
const SAFE_VALIDATION_PATTERNS: readonly RegExp[] = [
  /^Points must be a number$/i,
  /^Points cannot be negative$/i,
  /^Points cannot be more than \d+(?:\.\d+)?$/i,
  /^Feedback must be text$/i,
  /^Feedback must be \d+ characters or fewer$/i,
];

export function friendlyLmsError(
  codeOrStatus?: string | number | null,
  serverMessage?: string | null
): string {
  const candidates = [codeOrStatus, serverMessage];
  for (const candidate of candidates) {
    if (typeof candidate === "string") {
      const trimmed = candidate.trim();
      const key = trimmed.toLowerCase();
      if (key in ERROR_MESSAGES) return ERROR_MESSAGES[key];
      if (SAFE_VALIDATION_PATTERNS.some((re) => re.test(trimmed))) {
        return trimmed;
      }
    }
  }
  if (typeof codeOrStatus === "number") {
    if (codeOrStatus === 401) return ERROR_MESSAGES.unauthorized;
    if (codeOrStatus === 403) return ERROR_MESSAGES.forbidden;
    if (codeOrStatus === 404) return ERROR_MESSAGES.not_found;
    if (codeOrStatus === 409) return ERROR_MESSAGES.grade_changed;
    if (codeOrStatus === 503) return ERROR_MESSAGES.service_unavailable;
    return "Something went wrong. Please try again.";
  }
  return "Something went wrong. Please try again.";
}

// ── Cross-school "Needs Grading" Queue ───────────────────────

export type GradingQueueStatus = "needs_grading" | "resubmitted" | "draft_grade";

export interface GradingQueueItem {
  programId: string;
  programName: string;
  programCode: string;
  assignmentId: string;
  assignmentTitle: string;
  maxPoints: number;
  dueAt: string | null;
  enrollmentId: string;
  studentName: string;
  submissionId: string;
  attemptNo: number;
  submittedAt: string | null;
  isLate: boolean;
  hasPriorGrade: boolean;
  queueStatus: GradingQueueStatus;
  draftPoints: number | null;
}

export type GradingQueueFilter = "all" | "ungraded" | "resubmitted" | "late" | "draft";

const QUEUE_PRIORITY: Record<GradingQueueStatus, number> = {
  resubmitted: 0,
  needs_grading: 1,
  draft_grade: 2,
};

/**
 * Deterministic ordering for the Needs Grading queue:
 * 1. Resubmissions first, then ungraded submissions, then held drafts.
 * 2. Oldest submitted_at first (FIFO fairness so waiting students are graded first).
 * 3. Tie-break by studentName, then submissionId.
 */
export function sortGradingQueue(items: readonly GradingQueueItem[]): GradingQueueItem[] {
  return [...items].sort((a, b) => {
    const pDiff = QUEUE_PRIORITY[a.queueStatus] - QUEUE_PRIORITY[b.queueStatus];
    if (pDiff !== 0) return pDiff;
    const aTime = a.submittedAt ? Date.parse(a.submittedAt) : Number.MAX_SAFE_INTEGER;
    const bTime = b.submittedAt ? Date.parse(b.submittedAt) : Number.MAX_SAFE_INTEGER;
    const safeA = Number.isFinite(aTime) ? aTime : Number.MAX_SAFE_INTEGER;
    const safeB = Number.isFinite(bTime) ? bTime : Number.MAX_SAFE_INTEGER;
    if (safeA !== safeB) return safeA - safeB;
    const nameDiff = a.studentName.localeCompare(b.studentName);
    if (nameDiff !== 0) return nameDiff;
    return a.submissionId.localeCompare(b.submissionId);
  });
}

export function filterGradingQueue(
  items: readonly GradingQueueItem[],
  opts: { programId?: string | null; filter?: GradingQueueFilter; search?: string }
): GradingQueueItem[] {
  const q = (opts.search ?? "").trim().toLowerCase();
  return items.filter((item) => {
    if (opts.programId && opts.programId !== "all" && item.programId !== opts.programId) {
      return false;
    }
    if (opts.filter === "ungraded" && item.queueStatus !== "needs_grading") return false;
    if (opts.filter === "resubmitted" && item.queueStatus !== "resubmitted") return false;
    if (opts.filter === "late" && !item.isLate) return false;
    if (opts.filter === "draft" && item.queueStatus !== "draft_grade") return false;
    if (q) {
      const hay = `${item.studentName} ${item.assignmentTitle} ${item.programName} ${item.programCode}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export interface QueueNavigation {
  index: number;
  total: number;
  prev: GradingQueueItem | null;
  next: GradingQueueItem | null;
  hasPrev: boolean;
  hasNext: boolean;
}

export function getQueueNavigation(
  items: readonly GradingQueueItem[],
  currentSubmissionId: string | null
): QueueNavigation {
  if (items.length === 0 || !currentSubmissionId) {
    return { index: -1, total: items.length, prev: null, next: null, hasPrev: false, hasNext: false };
  }
  const index = items.findIndex((i) => i.submissionId === currentSubmissionId);
  if (index < 0) {
    return { index: -1, total: items.length, prev: null, next: null, hasPrev: false, hasNext: false };
  }
  const prev = index > 0 ? items[index - 1] : null;
  const next = index < items.length - 1 ? items[index + 1] : null;
  return {
    index,
    total: items.length,
    prev,
    next,
    hasPrev: prev !== null,
    hasNext: next !== null,
  };
}

// ── Staff Gradebook Aggregation ──────────────────────────────

export interface GradebookAssignment {
  id: string;
  title: string;
  maxPoints: number;
  dueAt: string | null;
  courseTitle: string;
}

export interface GradebookStudent {
  enrollmentId: string;
  name: string;
}

export type GradebookCellStatus = GradingStatus | "not_due";

export interface GradebookCell {
  assignmentId: string;
  enrollmentId: string;
  status: GradebookCellStatus;
  points: number | null;
  releasedAt: string | null;
  attemptNo: number;
  isLate: boolean;
  submissionId: string | null;
}

export interface GradebookStudentRow {
  enrollmentId: string;
  studentName: string;
  cells: Record<string, GradebookCell>;
  earnedPoints: number;
  possiblePoints: number;
  percent: number | null;
  missingCount: number;
  lateCount: number;
  needsGradingCount: number;
  heldDraftCount: number;
  gradedCount: number;
}

export interface GradebookSummary {
  studentCount: number;
  assignmentCount: number;
  averagePercent: number | null;
  totalMissing: number;
  totalLate: number;
  totalNeedsGrading: number;
  totalHeldDrafts: number;
}

export type GradebookFilter = "all" | "needs_grading" | "missing" | "late";

export function buildGradebook(
  students: readonly GradebookStudent[],
  assignments: readonly GradebookAssignment[],
  cellList: readonly GradebookCell[],
  now: Date = new Date()
): { rows: GradebookStudentRow[]; summary: GradebookSummary } {
  const byKey = new Map<string, GradebookCell>();
  for (const cell of cellList) {
    byKey.set(`${cell.enrollmentId}:${cell.assignmentId}`, cell);
  }

  let totalMissing = 0;
  let totalLate = 0;
  let totalNeedsGrading = 0;
  let totalHeldDrafts = 0;
  const percents: number[] = [];

  const rows: GradebookStudentRow[] = [...students]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((student) => {
      const cells: Record<string, GradebookCell> = {};
      let earnedPoints = 0;
      let possiblePoints = 0;
      let missingCount = 0;
      let lateCount = 0;
      let needsGradingCount = 0;
      let heldDraftCount = 0;
      let gradedCount = 0;

      for (const assignment of assignments) {
        const pastDue = isPastDue(assignment.dueAt, now);
        const existing = byKey.get(`${student.enrollmentId}:${assignment.id}`);
        const cell: GradebookCell = existing ?? {
          assignmentId: assignment.id,
          enrollmentId: student.enrollmentId,
          status: pastDue ? "missing" : "not_due",
          points: null,
          releasedAt: null,
          attemptNo: 0,
          isLate: false,
          submissionId: null,
        };
        cells[assignment.id] = cell;

        if (cell.status === "missing") {
          missingCount += 1;
        } else if (cell.status === "submitted" || cell.status === "late") {
          needsGradingCount += 1;
        } else if (cell.status === "graded" || cell.status === "released") {
          gradedCount += 1;
          if (cell.status === "graded") {
            heldDraftCount += 1;
          }
          if (cell.points !== null) {
            earnedPoints += cell.points;
            possiblePoints += assignment.maxPoints;
          }
        }
        if (cell.isLate) {
          lateCount += 1;
        }
      }

      const percent =
        possiblePoints > 0 ? Math.round((earnedPoints / possiblePoints) * 1000) / 10 : null;
      if (percent !== null) percents.push(percent);

      totalMissing += missingCount;
      totalLate += lateCount;
      totalNeedsGrading += needsGradingCount;
      totalHeldDrafts += heldDraftCount;

      return {
        enrollmentId: student.enrollmentId,
        studentName: student.name,
        cells,
        earnedPoints: Math.round(earnedPoints * 100) / 100,
        possiblePoints: Math.round(possiblePoints * 100) / 100,
        percent,
        missingCount,
        lateCount,
        needsGradingCount,
        heldDraftCount,
        gradedCount,
      };
    });

  const averagePercent =
    percents.length > 0
      ? Math.round((percents.reduce((s, p) => s + p, 0) / percents.length) * 10) / 10
      : null;

  return {
    rows,
    summary: {
      studentCount: students.length,
      assignmentCount: assignments.length,
      averagePercent,
      totalMissing,
      totalLate,
      totalNeedsGrading,
      totalHeldDrafts,
    },
  };
}

export function filterGradebookRows(
  rows: readonly GradebookStudentRow[],
  opts: { filter?: GradebookFilter; search?: string }
): GradebookStudentRow[] {
  const q = (opts.search ?? "").trim().toLowerCase();
  return rows.filter((row) => {
    if (opts.filter === "needs_grading" && row.needsGradingCount === 0) return false;
    if (opts.filter === "missing" && row.missingCount === 0) return false;
    if (opts.filter === "late" && row.lateCount === 0) return false;
    if (q && !row.studentName.toLowerCase().includes(q)) return false;
    return true;
  });
}

// ── Student "My Grades" Summary ──────────────────────────────

export interface StudentGradeRow {
  assignmentId: string;
  title: string;
  dueAt: string | null;
  maxPoints: number;
  points: number | null;
  percent: number | null;
  feedback: string | null;
  releasedAt: string | null;
  attemptNo: number;
  status: "graded" | "submitted" | "late" | "overdue" | "todo";
}

export interface StudentGradesSummary {
  earnedPoints: number;
  possiblePoints: number;
  percent: number | null;
  gradedCount: number;
  submittedCount: number;
  todoCount: number;
  rows: StudentGradeRow[];
}

export function buildStudentGradesSummary(
  items: readonly StudentAssignmentItem[]
): StudentGradesSummary {
  let earnedPoints = 0;
  let possiblePoints = 0;
  let gradedCount = 0;
  let submittedCount = 0;
  let todoCount = 0;

  const rows: StudentGradeRow[] = items.map((item) => {
    const maxPoints = Number(item.assignment.max_points);
    const releasedGrade = item.grade?.released_at ? item.grade : null;

    if (releasedGrade) {
      const pts = Number(releasedGrade.points);
      earnedPoints += pts;
      possiblePoints += maxPoints;
      gradedCount += 1;
      return {
        assignmentId: item.assignment.id,
        title: item.assignment.title,
        dueAt: item.assignment.due_at,
        maxPoints,
        points: pts,
        percent: maxPoints > 0 ? Math.round((pts / maxPoints) * 1000) / 10 : null,
        feedback: releasedGrade.feedback,
        releasedAt: releasedGrade.released_at,
        attemptNo: item.current?.attempt_no ?? 1,
        status: "graded",
      };
    }

    if (item.current) {
      submittedCount += 1;
      return {
        assignmentId: item.assignment.id,
        title: item.assignment.title,
        dueAt: item.assignment.due_at,
        maxPoints,
        points: null,
        percent: null,
        feedback: null,
        releasedAt: null,
        attemptNo: item.current.attempt_no,
        status: item.current.is_late ? "late" : "submitted",
      };
    }

    todoCount += 1;
    return {
      assignmentId: item.assignment.id,
      title: item.assignment.title,
      dueAt: item.assignment.due_at,
      maxPoints,
      points: null,
      percent: null,
      feedback: null,
      releasedAt: null,
      attemptNo: 0,
      status: item.overdue ? "overdue" : "todo",
    };
  });

  const percent =
    possiblePoints > 0 ? Math.round((earnedPoints / possiblePoints) * 1000) / 10 : null;

  return {
    earnedPoints: Math.round(earnedPoints * 100) / 100,
    possiblePoints: Math.round(possiblePoints * 100) / 100,
    percent,
    gradedCount,
    submittedCount,
    todoCount,
    rows,
  };
}

// ── Canvas-Style Lesson Flow & Linked Assignments ────────────

export interface FlatLessonNode {
  courseId: string;
  courseTitle: string;
  moduleId: string;
  moduleTitle: string;
  moduleIndex: number;
  moduleCount: number;
  lesson: LmsLesson;
  index: number;
  total: number;
  linkedAssignments: StudentAssignmentItem[];
}

export function flattenCourseLessons(
  courses: readonly LmsCourseTree[],
  assignments: readonly StudentAssignmentItem[] = []
): { lessons: FlatLessonNode[]; unlinkedAssignments: StudentAssignmentItem[] } {
  const byLessonId = new Map<string, StudentAssignmentItem[]>();
  const lessonIds = new Set<string>();

  for (const course of courses) {
    for (const mod of course.modules) {
      for (const lesson of mod.lessons) {
        lessonIds.add(lesson.id);
      }
    }
  }

  const unlinkedAssignments: StudentAssignmentItem[] = [];
  for (const item of assignments) {
    const lid = item.assignment.lesson_id;
    if (lid && lessonIds.has(lid)) {
      const list = byLessonId.get(lid) ?? [];
      list.push(item);
      byLessonId.set(lid, list);
    } else {
      unlinkedAssignments.push(item);
    }
  }

  const rawNodes: Omit<FlatLessonNode, "index" | "total">[] = [];
  for (const course of courses) {
    const moduleCount = course.modules.length;
    course.modules.forEach((mod, mIdx) => {
      for (const lesson of mod.lessons) {
        rawNodes.push({
          courseId: course.id,
          courseTitle: course.title,
          moduleId: mod.id,
          moduleTitle: mod.title,
          moduleIndex: mIdx,
          moduleCount,
          lesson,
          linkedAssignments: byLessonId.get(lesson.id) ?? [],
        });
      }
    });
  }

  const total = rawNodes.length;
  const lessons: FlatLessonNode[] = rawNodes.map((node, index) => ({
    ...node,
    index,
    total,
  }));

  return { lessons, unlinkedAssignments };
}

export interface LessonNavigation {
  current: FlatLessonNode | null;
  prev: FlatLessonNode | null;
  next: FlatLessonNode | null;
  index: number;
  total: number;
}

export function getLessonNavigation(
  lessons: readonly FlatLessonNode[],
  lessonId: string
): LessonNavigation {
  const index = lessons.findIndex((n) => n.lesson.id === lessonId);
  if (index < 0) {
    return { current: null, prev: null, next: null, index: -1, total: lessons.length };
  }
  return {
    current: lessons[index],
    prev: index > 0 ? lessons[index - 1] : null,
    next: index < lessons.length - 1 ? lessons[index + 1] : null,
    index,
    total: lessons.length,
  };
}
