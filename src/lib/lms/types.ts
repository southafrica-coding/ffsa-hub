// Training Department LMS Wave A — shared types & JSON contracts.
// Clean, camelCase API contracts designed for both Hub UI and apps/mobile.

export type GraderScope = "all" | string[];

export type LmsGraderAccess = {
  authorized: boolean;
  scope: GraderScope;
  reasons: string[];
};

// ── Grading Queue ────────────────────────────────────────────

export type GradingQueueItemStatus =
  | "needs_grading"
  | "resubmitted"
  | "graded_unreleased";

export type GradingQueueFilterStatus =
  | "ungraded"
  | "needs_grading"
  | "resubmitted"
  | "graded_unreleased"
  | "all_pending";

export const GRADING_QUEUE_FILTER_STATUSES: readonly GradingQueueFilterStatus[] = [
  "ungraded",
  "needs_grading",
  "resubmitted",
  "graded_unreleased",
  "all_pending",
] as const;

export type PreviousGradeSummary = {
  attemptNo: number;
  points: number;
  gradedAt: string;
  releasedAt: string | null;
};

export type GradingQueueItem = {
  submissionId: string;
  assignmentId: string;
  assignmentTitle: string;
  courseId: string;
  courseTitle: string;
  programId: string;
  programName: string;
  programCode: string | null;
  enrollmentId: string;
  studentUserId: string;
  studentName: string;
  studentEmail: string | null;
  attemptNo: number;
  totalAttempts: number;
  isResubmission: boolean;
  isLate: boolean;
  queueStatus: GradingQueueItemStatus;
  dueAt: string | null;
  submittedAt: string;
  maxPoints: number;
  waitHours: number;
  isOverdueToGrade: boolean;
  previousGrade: PreviousGradeSummary | null;
  currentGrade: {
    points: number;
    gradedAt: string;
    releasedAt: string | null;
  } | null;
};

export type GradingQueueSummary = {
  total: number;
  needsGrading: number;
  resubmitted: number;
  gradedUnreleased: number;
  overdueToGrade: number;
  lateSubmissions: number;
};

export type GradingQueueResponse = {
  items: GradingQueueItem[];
  summary: GradingQueueSummary;
  filters: {
    programId: string | null;
    courseId: string | null;
    status: GradingQueueFilterStatus;
    overdueHours: number;
  };
  scope: {
    mode: "all" | "programs";
    programIds: string[] | null;
  };
};

// ── Course Gradebook ─────────────────────────────────────────

export type GradebookCellStatus =
  | "released"
  | "graded_unreleased"
  | "resubmitted"
  | "needs_grading"
  | "draft"
  | "missing"
  | "not_started";

export type GradebookCell = {
  assignmentId: string;
  submissionId: string | null;
  status: GradebookCellStatus;
  attemptNo: number;
  totalAttempts: number;
  isLate: boolean;
  submittedAt: string | null;
  points: number | null;
  maxPoints: number;
  percentage: number | null;
  gradedAt: string | null;
  releasedAt: string | null;
};

export type GradebookAssignmentColumn = {
  id: string;
  title: string;
  dueAt: string | null;
  maxPoints: number;
  published: boolean;
  allowLate: boolean;
  submittedCount: number;
  gradedCount: number;
  releasedCount: number;
  needsGradingCount: number;
  resubmittedCount: number;
  missingCount: number;
  lateCount: number;
  averagePoints: number | null;
  averagePercent: number | null;
};

export type GradebookStudentCounts = {
  total: number;
  submitted: number;
  graded: number;
  released: number;
  needsGrading: number;
  resubmitted: number;
  missing: number;
  late: number;
};

export type GradebookStudentRow = {
  enrollmentId: string;
  studentUserId: string;
  studentName: string;
  studentEmail: string | null;
  enrollmentStatus: string;
  pointsEarned: number;
  pointsPossible: number;
  gradedPointsPossible: number;
  percentage: number | null;
  gradedPercentage: number | null;
  counts: GradebookStudentCounts;
  cells: GradebookCell[];
};

export type CourseGradebookResponse = {
  course: {
    id: string;
    programId: string;
    programName: string;
    programCode: string | null;
    title: string;
    description: string | null;
    published: boolean;
  };
  assignments: GradebookAssignmentColumn[];
  students: GradebookStudentRow[];
  summary: {
    studentCount: number;
    assignmentCount: number;
    publishedAssignmentCount: number;
    totalPointsPossible: number;
    averagePointsEarned: number | null;
    averagePercentage: number | null;
    completionRate: number | null;
    needsGradingCount: number;
    resubmittedCount: number;
    missingCount: number;
    lateCount: number;
  };
};

// ── Student "My Grades" ──────────────────────────────────────

export type StudentAssignmentStatus =
  | "graded"
  | "submitted"
  | "draft"
  | "missing"
  | "not_started";

export type StudentAttemptSummary = {
  submissionId: string;
  attemptNo: number;
  status: "draft" | "submitted";
  submittedAt: string | null;
  isLate: boolean;
  /** Only populated once lms_grades.released_at is non-null. */
  grade: {
    points: number;
    feedback: string | null;
    releasedAt: string;
  } | null;
};

export type StudentAssignmentGrade = {
  assignmentId: string;
  title: string;
  dueAt: string | null;
  allowLate: boolean;
  maxPoints: number;
  status: StudentAssignmentStatus;
  attemptCount: number;
  isLate: boolean;
  submittedAt: string | null;
  /** Released grade on the latest submitted attempt (null if unreleased). */
  points: number | null;
  percentage: number | null;
  feedback: string | null;
  releasedAt: string | null;
  resubmissionHistory: StudentAttemptSummary[];
};

export type StudentCourseGrades = {
  enrollmentId: string;
  programId: string;
  programName: string;
  programCode: string | null;
  courseId: string;
  courseTitle: string;
  pointsEarned: number;
  pointsPossible: number;
  gradedPointsPossible: number;
  percentage: number | null;
  gradedPercentage: number | null;
  counts: {
    total: number;
    submitted: number;
    graded: number;
    awaitingGrade: number;
    missing: number;
    late: number;
  };
  assignments: StudentAssignmentGrade[];
};

export type UpcomingAssignmentItem = {
  assignmentId: string;
  title: string;
  courseId: string;
  courseTitle: string;
  programId: string;
  programName: string;
  enrollmentId: string;
  dueAt: string;
  hoursUntilDue: number;
  maxPoints: number;
  hasDraft: boolean;
};

export type StudentMyGradesResponse = {
  studentUserId: string;
  courses: StudentCourseGrades[];
  upcomingDue: UpcomingAssignmentItem[];
  summary: {
    enrolledCourses: number;
    totalAssignments: number;
    submittedAssignments: number;
    gradedAssignments: number;
    missingAssignments: number;
    upcomingCount: number;
    overallPointsEarned: number;
    overallGradedPointsPossible: number;
    overallPercentage: number | null;
  };
};

// ── Notifications ────────────────────────────────────────────

export type LmsNotificationChannelSummary = {
  recipients: number;
  skippedMuted: number;
  skippedDuplicate: number;
  inApp: number;
  slack: number;
  email: number;
  dryRun: boolean;
};

export type DueSoonCandidate = {
  assignmentId: string;
  assignmentTitle: string;
  courseId: string;
  courseTitle: string;
  programId: string;
  programName: string;
  enrollmentId: string;
  studentUserId: string;
  dueAt: string;
  hasSubmitted: boolean;
};

export type DueSoonReminder = DueSoonCandidate & {
  hoursUntilDue: number;
  dedupeKey: string;
};
