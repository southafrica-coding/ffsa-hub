// LMS Wave B shared types (migrations 542-544 + 305 modules/lessons).
// Pure types & constants; no database or server-only imports.

export type WaveBError = {
  code?: string;
  message: string;
};

export type WaveBResult<T> =
  | { status: "ok"; data: T }
  | { status: "not_found"; message?: string }
  | { status: "forbidden"; message?: string }
  | { status: "bad_request"; message: string }
  | {
      status: "conflict";
      message: string;
      pendingManualCount?: number;
      pendingQuestionIds?: string[];
    }
  | { status: "time_limit_exceeded"; message: string }
  | { status: "error"; error: WaveBError };

export type StudentProfile = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  preferredName: string | null;
  displayName: string;
  email: string | null;
};

export type StudentLookup = (userIds: string[]) => Promise<Map<string, StudentProfile>>;

// ── Modules, Lessons & Attachments (305 + 544) ──────────────────────

export type LessonContentType = "rich_text" | "link";
export const LESSON_CONTENT_TYPES: readonly LessonContentType[] = ["rich_text", "link"];

export type AttachmentKind = "video_embed" | "file";
export const ATTACHMENT_KINDS: readonly AttachmentKind[] = ["video_embed", "file"];

export type VideoProvider = "youtube" | "vimeo" | "loom" | "cloudflare_stream" | "custom";
export const VIDEO_PROVIDERS: readonly VideoProvider[] = [
  "youtube",
  "vimeo",
  "loom",
  "cloudflare_stream",
  "custom",
];

export type AllowedAttachmentBucket = "lms-materials" | "lms-lesson-files" | "lms-attachments";
export const ALLOWED_ATTACHMENT_BUCKETS: readonly AllowedAttachmentBucket[] = [
  "lms-materials",
  "lms-lesson-files",
  "lms-attachments",
];

export type LessonAttachmentDto = {
  id: string;
  lessonId: string;
  courseId: string;
  kind: AttachmentKind;
  title: string;
  sortOrder: number;
  provider: VideoProvider | null;
  embedUrl: string | null;
  durationSeconds: number | null;
  caption: string | null;
  storageBucket: AllowedAttachmentBucket | null;
  storagePath: string | null;
  fileName: string | null;
  mimeType: string | null;
  fileSizeBytes: number | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type LessonProgressStatus = "not_started" | "in_progress" | "completed";
export const LESSON_PROGRESS_STATUSES: readonly LessonProgressStatus[] = [
  "not_started",
  "in_progress",
  "completed",
];

export type LessonProgressDto = {
  id: string;
  enrollmentId: string;
  lessonId: string;
  courseId: string;
  studentUserId: string;
  status: LessonProgressStatus;
  progressPct: number;
  lastPositionSeconds: number | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ModuleLessonDto = {
  id: string;
  moduleId: string;
  title: string;
  contentType: LessonContentType;
  body: string | null;
  linkUrl: string | null;
  sortOrder: number;
  published: boolean;
  createdAt: string;
  updatedAt: string;
  attachments: LessonAttachmentDto[];
  progress?: {
    status: LessonProgressStatus;
    progressPct: number;
    lastPositionSeconds: number | null;
    completedAt: string | null;
  };
};

export type CourseModuleDto = {
  id: string;
  courseId: string;
  title: string;
  sortOrder: number;
  published: boolean;
  createdAt: string;
  updatedAt: string;
  lessons: ModuleLessonDto[];
  unlockState: {
    unlocked: boolean;
    reason: "staff" | "first_module" | "previous_completed" | "previous_incomplete" | "unpublished";
    prerequisiteModuleId: string | null;
  };
  completion?: {
    totalLessons: number;
    completedLessons: number;
    inProgressLessons: number;
    completionPct: number;
  };
};

// ── Quizzes, Questions, Attempts & Answers (542) ────────────────────

export type QuizStatus = "draft" | "published" | "archived";
export const QUIZ_STATUSES: readonly QuizStatus[] = ["draft", "published", "archived"];

export type QuizQuestionType = "multiple_choice" | "multi_select" | "true_false" | "short_answer";
export const QUIZ_QUESTION_TYPES: readonly QuizQuestionType[] = [
  "multiple_choice",
  "multi_select",
  "true_false",
  "short_answer",
];

export type QuizAttemptStatus = "in_progress" | "submitted" | "graded";
export const QUIZ_ATTEMPT_STATUSES: readonly QuizAttemptStatus[] = [
  "in_progress",
  "submitted",
  "graded",
];

export type QuizDto = {
  id: string;
  courseId: string;
  moduleId: string | null;
  lessonId: string | null;
  title: string;
  instructions: string | null;
  status: QuizStatus;
  timeLimitMinutes: number | null;
  maxAttempts: number | null;
  passingScorePct: number | null;
  shuffleQuestions: boolean;
  showAnswersAfterSubmit: boolean;
  dueAt: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type QuizQuestionKeyDto = {
  questionId: string;
  correctAnswerJson: unknown;
  explanation: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

export type QuizQuestionDto = {
  id: string;
  quizId: string;
  questionType: QuizQuestionType;
  prompt: string;
  optionsJson: unknown[] | null;
  points: number;
  sortOrder: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** Present ONLY for authorized staff/graders; NEVER populated for students. */
  answerKey?: QuizQuestionKeyDto | null;
};

export type QuizAttemptDto = {
  id: string;
  quizId: string;
  enrollmentId: string;
  studentUserId: string;
  attemptNo: number;
  status: QuizAttemptStatus;
  startedAt: string;
  submittedAt: string | null;
  scorePoints: number | null;
  maxPoints: number | null;
  percentage: number | null;
  passed: boolean | null;
  gradedBy: string | null;
  gradedAt: string | null;
  createdAt: string;
  updatedAt: string;
  student?: StudentProfile;
};

export type QuizAnswerDto = {
  id: string;
  attemptId: string;
  questionId: string;
  answerJson: unknown;
  isCorrect: boolean | null;
  pointsAwarded: number | null;
  feedback: string | null;
  gradedBy: string | null;
  gradedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AutoGradeSummaryDto = {
  attemptId: string;
  status: QuizAttemptStatus;
  scorePoints: number;
  maxPoints: number;
  percentage: number;
  passed: boolean | null;
  autoGradedCount: number;
  pendingManualCount: number;
};

// ── Progress Summary (543) ──────────────────────────────────────────

export type CourseProgressRowDto = {
  programId: string;
  programName: string;
  courseId: string;
  courseTitle: string;
  enrollmentId: string;
  studentUserId: string;
  firstName: string | null;
  lastName: string | null;
  preferredName: string | null;
  displayName: string;
  email: string | null;
  enrollmentStatus: string;
  viewerRole: "staff" | "student";
  totalLessons: number;
  completedLessons: number;
  inProgressLessons: number;
  notStartedLessons: number;
  completionPct: number;
  lastActivityAt: string | null;
};
