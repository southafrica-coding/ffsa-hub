/**
 * Training LMS Wave B — typed API client & validation helpers.
 * Contract source of truth: PR #906 (origin/hub-backend/training-lms-wave-b).
 *
 * Security rule:
 * - StudentQuizQuestion NEVER declares, reads, or forwards `answerKey`.
 * - Video embed URLs are restricted to https:// YouTube, Vimeo, or Loom hosts.
 */

export type LessonContentType = "rich_text" | "link";
export type AttachmentKind = "video_embed" | "file";
export type VideoProvider = "youtube" | "vimeo" | "loom" | "cloudflare_stream" | "custom";
export type AllowedAttachmentBucket =
  | "lms-materials"
  | "lms-lesson-files"
  | "lms-attachments";
export type LessonProgressStatus = "not_started" | "in_progress" | "completed";
export type QuizStatus = "draft" | "published" | "archived";
export type QuizQuestionType =
  | "multiple_choice"
  | "multi_select"
  | "true_false"
  | "short_answer";
export type QuizAttemptStatus = "in_progress" | "submitted" | "graded";

export type StudentProfile = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  preferredName: string | null;
  displayName: string;
  email: string | null;
};

export type LessonAttachment = {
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

export type ModuleLesson = {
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
  attachments: LessonAttachment[];
  progress?: {
    status: LessonProgressStatus;
    progressPct: number;
    lastPositionSeconds: number | null;
    completedAt: string | null;
  };
};

export type CourseModule = {
  id: string;
  courseId: string;
  title: string;
  sortOrder: number;
  published: boolean;
  createdAt: string;
  updatedAt: string;
  lessons: ModuleLesson[];
  unlockState: {
    unlocked: boolean;
    reason:
      | "staff"
      | "first_module"
      | "previous_completed"
      | "previous_incomplete"
      | "unpublished";
    prerequisiteModuleId: string | null;
  };
  completion?: {
    totalLessons: number;
    completedLessons: number;
    inProgressLessons: number;
    completionPct: number;
  };
};

export type Quiz = {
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

export type QuizQuestionKey = {
  questionId: string;
  correctAnswerJson: unknown;
  explanation: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Student-facing quiz question shape: intentionally has NO answerKey field. */
export type StudentQuizQuestion = {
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
};

/** Staff-facing quiz question shape: includes staff-only answerKey. */
export type StaffQuizQuestion = StudentQuizQuestion & {
  answerKey?: QuizQuestionKey | null;
};

export type QuizAttempt = {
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

export type QuizAnswer = {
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

export type AutoGradeSummary = {
  attemptId: string;
  status: QuizAttemptStatus;
  scorePoints: number;
  maxPoints: number;
  percentage: number;
  passed: boolean | null;
  autoGradedCount: number;
  pendingManualCount: number;
};

export type CourseProgressRow = {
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

export type StaffCourseProgressSummary = {
  courseId: string;
  viewerRole: "staff";
  summary: {
    enrolledStudents: number;
    completedStudents: number;
    averageCompletionPct: number;
  };
  students: CourseProgressRow[];
};

export type MyProgressSummary = {
  summary: {
    totalCourses: number;
    completedCourses: number;
    totalLessons: number;
    completedLessons: number;
    overallCompletionPct: number;
  };
  courses: CourseProgressRow[];
};

export type WaveBApiError = {
  status: number;
  code: string;
  message: string;
  isUnavailable: boolean;
};

export type WaveBResponse<T> =
  | { ok: true; data: T }
  | { ok: false; error: WaveBApiError };

export function formatFriendlyWaveBError(
  status: number,
  code?: string,
  serverMessage?: string
): WaveBApiError {
  if (status === 503 || code === "lms_unavailable") {
    return {
      status: 503,
      code: "lms_unavailable",
      message:
        "This classroom feature is still being turned on for your campus. Please check back shortly.",
      isUnavailable: true,
    };
  }
  if (status === 401) {
    return {
      status,
      code: code ?? "unauthorized",
      message: "Please sign in again to continue.",
      isUnavailable: false,
    };
  }
  if (status === 403 || code === "forbidden") {
    return {
      status,
      code: code ?? "forbidden",
      message: "You do not have permission to perform this action.",
      isUnavailable: false,
    };
  }
  if (status === 404 || code === "not_found") {
    return {
      status,
      code: code ?? "not_found",
      message: "We could not find that classroom item. It may have been removed.",
      isUnavailable: false,
    };
  }
  if (status === 409 || code === "conflict") {
    return {
      status,
      code: code ?? "conflict",
      message:
        serverMessage && serverMessage.length <= 160
          ? serverMessage
          : "This item was updated elsewhere or has already been submitted.",
      isUnavailable: false,
    };
  }
  if (
    (status === 400 || code === "bad_request" || code === "invalid_request") &&
    serverMessage &&
    /data constraint/i.test(serverMessage)
  ) {
    return {
      status,
      code: code ?? "invalid_request",
      message:
        "This couldn't be saved. If a quiz time limit or due date has passed, the attempt can no longer be changed.",
      isUnavailable: false,
    };
  }
  if (status === 400 || code === "bad_request" || code === "invalid_request") {
    return {
      status,
      code: code ?? "bad_request",
      message:
        serverMessage && serverMessage.length <= 180
          ? serverMessage
          : "Please check your entries and try again.",
      isUnavailable: false,
    };
  }
  return {
    status,
    code: code ?? "lms_operation_failed",
    message: "Something went wrong while talking to the classroom. Please try again.",
    isUnavailable: false,
  };
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

async function waveBRequest<T>(
  url: string,
  init?: RequestInit,
  fetchFn: FetchLike = fetch
): Promise<WaveBResponse<T>> {
  try {
    const res = await fetchFn(url, {
      ...init,
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
    });
    let payload: unknown = null;
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }
    if (!res.ok) {
      const errObj =
        payload && typeof payload === "object"
          ? (payload as { error?: string; message?: string })
          : {};
      return {
        ok: false,
        error: formatFriendlyWaveBError(res.status, errObj.error, errObj.message),
      };
    }
    return { ok: true, data: payload as T };
  } catch {
    return {
      ok: false,
      error: {
        status: 0,
        code: "network_error",
        message: "Could not reach the server. Check your connection and try again.",
        isUnavailable: false,
      },
    };
  }
}

// ── Validation Helpers ──────────────────────────────────────────────

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be",
  "www.youtube-nocookie.com",
]);
const VIMEO_HOSTS = new Set(["vimeo.com", "www.vimeo.com", "player.vimeo.com"]);
const LOOM_HOSTS = new Set(["loom.com", "www.loom.com"]);

export function validateVideoEmbedUrl(
  raw: string
):
  | { ok: true; url: string; provider: "youtube" | "vimeo" | "loom" }
  | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "Enter an https:// YouTube, Vimeo, or Loom link." };
  }
  if (/[\s"'<>\\\x00-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, error: "Video URL contains unsupported characters." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Enter a valid web address starting with https://." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Video embeds must start with https:// (secure link)." };
  }
  const host = parsed.hostname.toLowerCase();
  if (YOUTUBE_HOSTS.has(host)) return { ok: true, url: trimmed, provider: "youtube" };
  if (VIMEO_HOSTS.has(host)) return { ok: true, url: trimmed, provider: "vimeo" };
  if (LOOM_HOSTS.has(host)) return { ok: true, url: trimmed, provider: "loom" };
  return {
    ok: false,
    error: "Only YouTube, Vimeo, and Loom https:// links are supported for video embeds.",
  };
}

export function validateLessonLinkUrl(
  raw: string
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: "Enter a link URL." };
  if (/[\s"'<>\\\x00-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, error: "Link URL contains unsupported characters." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Enter a valid URL starting with https:// or http://." };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "Links must start with https:// or http://." };
  }
  return { ok: true, url: trimmed };
}

export type TrackStatus = "completed" | "on_track" | "behind" | "not_started";

export function classifyStudentTrackStatus(
  row: Pick<CourseProgressRow, "totalLessons" | "completedLessons" | "completionPct" | "lastActivityAt">,
  nowMs: number = Date.now()
): TrackStatus {
  if (row.totalLessons > 0 && row.completedLessons >= row.totalLessons) {
    return "completed";
  }
  if (row.completedLessons === 0 && !row.lastActivityAt) {
    return "not_started";
  }
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  const stale =
    row.lastActivityAt !== null &&
    !Number.isNaN(Date.parse(row.lastActivityAt)) &&
    nowMs - Date.parse(row.lastActivityAt) > sevenDaysMs;
  if (stale || row.completionPct < 30) {
    return "behind";
  }
  return "on_track";
}

// ── Pillar 1: Modules, Lessons & Attachments API ────────────────────

export function listCourseModulesApi(courseId: string, fetchFn?: FetchLike) {
  return waveBRequest<{ courseId: string; modules: CourseModule[] }>(
    `/api/lms/courses/${encodeURIComponent(courseId)}/modules`,
    { method: "GET" },
    fetchFn
  );
}

export function createCourseModuleApi(
  courseId: string,
  body: { title: string; published?: boolean; sortOrder?: number },
  fetchFn?: FetchLike
) {
  return waveBRequest<CourseModule>(
    `/api/lms/courses/${encodeURIComponent(courseId)}/modules`,
    { method: "POST", body: JSON.stringify(body) },
    fetchFn
  );
}

export function reorderCourseModulesApi(
  courseId: string,
  ids: string[],
  fetchFn?: FetchLike
) {
  return waveBRequest<{ reordered: string[] }>(
    `/api/lms/courses/${encodeURIComponent(courseId)}/modules/reorder`,
    { method: "PUT", body: JSON.stringify({ ids }) },
    fetchFn
  );
}

export function updateCourseModuleApi(
  moduleId: string,
  body: { title?: string; published?: boolean; sortOrder?: number },
  fetchFn?: FetchLike
) {
  return waveBRequest<Omit<CourseModule, "lessons" | "unlockState">>(
    `/api/lms/modules/${encodeURIComponent(moduleId)}`,
    { method: "PATCH", body: JSON.stringify(body) },
    fetchFn
  );
}

export function deleteCourseModuleApi(moduleId: string, fetchFn?: FetchLike) {
  return waveBRequest<{ deleted: true; id: string }>(
    `/api/lms/modules/${encodeURIComponent(moduleId)}`,
    { method: "DELETE" },
    fetchFn
  );
}

export function createModuleLessonApi(
  moduleId: string,
  body: {
    title: string;
    contentType: LessonContentType;
    body?: string;
    linkUrl?: string;
    published?: boolean;
    sortOrder?: number;
  },
  fetchFn?: FetchLike
) {
  return waveBRequest<ModuleLesson>(
    `/api/lms/modules/${encodeURIComponent(moduleId)}/lessons`,
    { method: "POST", body: JSON.stringify(body) },
    fetchFn
  );
}

export function reorderModuleLessonsApi(
  moduleId: string,
  ids: string[],
  fetchFn?: FetchLike
) {
  return waveBRequest<{ reordered: string[] }>(
    `/api/lms/modules/${encodeURIComponent(moduleId)}/lessons/reorder`,
    { method: "PUT", body: JSON.stringify({ ids }) },
    fetchFn
  );
}

export function updateModuleLessonApi(
  lessonId: string,
  body: {
    title?: string;
    contentType?: LessonContentType;
    body?: string | null;
    linkUrl?: string | null;
    published?: boolean;
    sortOrder?: number;
  },
  fetchFn?: FetchLike
) {
  return waveBRequest<ModuleLesson>(
    `/api/lms/lessons/${encodeURIComponent(lessonId)}`,
    { method: "PATCH", body: JSON.stringify(body) },
    fetchFn
  );
}

export function deleteModuleLessonApi(lessonId: string, fetchFn?: FetchLike) {
  return waveBRequest<{ deleted: true; id: string }>(
    `/api/lms/lessons/${encodeURIComponent(lessonId)}`,
    { method: "DELETE" },
    fetchFn
  );
}

export type CreateVideoAttachmentPayload = {
  kind: "video_embed";
  title: string;
  /** "custom" is used for https external links (any host) per #906 VIDEO_HOST_CHECKS. */
  provider: "youtube" | "vimeo" | "loom" | "custom";
  embedUrl: string;
  durationSeconds?: number | null;
  caption?: string | null;
  sortOrder?: number;
};

export type CreateFileAttachmentPayload = {
  kind: "file";
  title: string;
  storageBucket: AllowedAttachmentBucket;
  storagePath: string;
  fileName: string;
  fileSizeBytes: number;
  mimeType?: string | null;
  sortOrder?: number;
};

export function createLessonAttachmentApi(
  lessonId: string,
  body: CreateVideoAttachmentPayload | CreateFileAttachmentPayload,
  fetchFn?: FetchLike
) {
  return waveBRequest<LessonAttachment>(
    `/api/lms/lessons/${encodeURIComponent(lessonId)}/attachments`,
    { method: "POST", body: JSON.stringify(body) },
    fetchFn
  );
}

export function reorderLessonAttachmentsApi(
  lessonId: string,
  ids: string[],
  fetchFn?: FetchLike
) {
  return waveBRequest<{ reordered: string[] }>(
    `/api/lms/lessons/${encodeURIComponent(lessonId)}/attachments`,
    { method: "PUT", body: JSON.stringify({ ids }) },
    fetchFn
  );
}

export function deleteLessonAttachmentApi(
  lessonId: string,
  attachmentId: string,
  fetchFn?: FetchLike
) {
  return waveBRequest<{ deleted: true; id: string }>(
    `/api/lms/lessons/${encodeURIComponent(lessonId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { method: "DELETE" },
    fetchFn
  );
}

// ── Pillar 2: Quizzes, Questions, Attempts & Grading API ────────────

export function listCourseQuizzesApi(
  courseId: string,
  filters?: { moduleId?: string; lessonId?: string; status?: QuizStatus },
  fetchFn?: FetchLike
) {
  const qs = new URLSearchParams();
  if (filters?.moduleId) qs.set("moduleId", filters.moduleId);
  if (filters?.lessonId) qs.set("lessonId", filters.lessonId);
  if (filters?.status) qs.set("status", filters.status);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return waveBRequest<{ courseId: string; quizzes: Quiz[] }>(
    `/api/lms/courses/${encodeURIComponent(courseId)}/quizzes${suffix}`,
    { method: "GET" },
    fetchFn
  );
}

export type QuizWriteBody = {
  title?: string;
  instructions?: string | null;
  moduleId?: string | null;
  lessonId?: string | null;
  status?: QuizStatus;
  timeLimitMinutes?: number | null;
  maxAttempts?: number | null;
  passingScorePct?: number | null;
  shuffleQuestions?: boolean;
  showAnswersAfterSubmit?: boolean;
  dueAt?: string | null;
};

export function createCourseQuizApi(
  courseId: string,
  body: QuizWriteBody & { title: string },
  fetchFn?: FetchLike
) {
  return waveBRequest<Quiz>(
    `/api/lms/courses/${encodeURIComponent(courseId)}/quizzes`,
    { method: "POST", body: JSON.stringify(body) },
    fetchFn
  );
}

export function getStaffQuizApi(quizId: string, fetchFn?: FetchLike) {
  return waveBRequest<{ quiz: Quiz; questions: StaffQuizQuestion[] }>(
    `/api/lms/quizzes/${encodeURIComponent(quizId)}`,
    { method: "GET" },
    fetchFn
  );
}

/**
 * Student-safe quiz loader: returns StudentQuizQuestion[] and explicitly
 * discards any non-student properties if ever present in an unexpected payload.
 */
export async function getStudentQuizApi(
  quizId: string,
  fetchFn?: FetchLike
): Promise<WaveBResponse<{ quiz: Quiz; questions: StudentQuizQuestion[] }>> {
  const res = await waveBRequest<{ quiz: Quiz; questions: StudentQuizQuestion[] }>(
    `/api/lms/quizzes/${encodeURIComponent(quizId)}`,
    { method: "GET" },
    fetchFn
  );
  if (!res.ok) return res;
  const safeQuestions: StudentQuizQuestion[] = (res.data.questions ?? []).map((q) => ({
    id: q.id,
    quizId: q.quizId,
    questionType: q.questionType,
    prompt: q.prompt,
    optionsJson: q.optionsJson ?? null,
    points: q.points,
    sortOrder: q.sortOrder,
    createdBy: q.createdBy ?? null,
    createdAt: q.createdAt,
    updatedAt: q.updatedAt,
  }));
  return { ok: true, data: { quiz: res.data.quiz, questions: safeQuestions } };
}

export function updateQuizApi(
  quizId: string,
  body: QuizWriteBody,
  fetchFn?: FetchLike
) {
  return waveBRequest<Quiz>(
    `/api/lms/quizzes/${encodeURIComponent(quizId)}`,
    { method: "PATCH", body: JSON.stringify(body) },
    fetchFn
  );
}

export function deleteQuizApi(quizId: string, fetchFn?: FetchLike) {
  return waveBRequest<{ deleted: true; id: string }>(
    `/api/lms/quizzes/${encodeURIComponent(quizId)}`,
    { method: "DELETE" },
    fetchFn
  );
}

export type QuestionWriteBody = {
  questionType?: QuizQuestionType;
  prompt?: string;
  optionsJson?: unknown[] | null;
  points?: number;
  sortOrder?: number;
  correctAnswerJson?: unknown;
  explanation?: string | null;
};

export function createQuizQuestionApi(
  quizId: string,
  body: QuestionWriteBody & { questionType: QuizQuestionType; prompt: string },
  fetchFn?: FetchLike
) {
  return waveBRequest<StaffQuizQuestion>(
    `/api/lms/quizzes/${encodeURIComponent(quizId)}/questions`,
    { method: "POST", body: JSON.stringify(body) },
    fetchFn
  );
}

export function updateQuizQuestionApi(
  quizId: string,
  questionId: string,
  body: QuestionWriteBody,
  fetchFn?: FetchLike
) {
  return waveBRequest<StaffQuizQuestion>(
    `/api/lms/quizzes/${encodeURIComponent(quizId)}/questions/${encodeURIComponent(questionId)}`,
    { method: "PATCH", body: JSON.stringify(body) },
    fetchFn
  );
}

export function reorderQuizQuestionsApi(
  quizId: string,
  ids: string[],
  fetchFn?: FetchLike
) {
  return waveBRequest<{ reordered: string[] }>(
    `/api/lms/quizzes/${encodeURIComponent(quizId)}/questions`,
    { method: "PUT", body: JSON.stringify({ ids }) },
    fetchFn
  );
}

export function deleteQuizQuestionApi(
  quizId: string,
  questionId: string,
  fetchFn?: FetchLike
) {
  return waveBRequest<{ deleted: true; id: string }>(
    `/api/lms/quizzes/${encodeURIComponent(quizId)}/questions/${encodeURIComponent(questionId)}`,
    { method: "DELETE" },
    fetchFn
  );
}

export function listQuizAttemptsApi(
  quizId: string,
  filters?: { status?: QuizAttemptStatus; needsGrading?: boolean },
  fetchFn?: FetchLike
) {
  const qs = new URLSearchParams();
  if (filters?.status) qs.set("status", filters.status);
  if (filters?.needsGrading) qs.set("needsGrading", "true");
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return waveBRequest<{ quizId: string; attempts: QuizAttempt[] }>(
    `/api/lms/quizzes/${encodeURIComponent(quizId)}/attempts${suffix}`,
    { method: "GET" },
    fetchFn
  );
}

export function startQuizAttemptApi(quizId: string, fetchFn?: FetchLike) {
  return waveBRequest<QuizAttempt>(
    `/api/lms/quizzes/${encodeURIComponent(quizId)}/attempts`,
    { method: "POST" },
    fetchFn
  );
}

export function getQuizAttemptDetailApi(
  quizId: string,
  attemptId: string,
  fetchFn?: FetchLike
) {
  return waveBRequest<{ attempt: QuizAttempt; answers: QuizAnswer[] }>(
    `/api/lms/quizzes/${encodeURIComponent(quizId)}/attempts/${encodeURIComponent(attemptId)}`,
    { method: "GET" },
    fetchFn
  );
}

export function saveQuizAttemptAnswersApi(
  quizId: string,
  attemptId: string,
  answers: Array<{ questionId: string; answerJson: unknown }>,
  fetchFn?: FetchLike
) {
  return waveBRequest<{
    attemptId: string;
    saved: Array<{ id: string; questionId: string; answerJson: unknown; updatedAt: string }>;
  }>(
    `/api/lms/quizzes/${encodeURIComponent(quizId)}/attempts/${encodeURIComponent(attemptId)}/answers`,
    { method: "PUT", body: JSON.stringify({ answers }) },
    fetchFn
  );
}

export function submitQuizAttemptApi(
  quizId: string,
  attemptId: string,
  answers?: Array<{ questionId: string; answerJson: unknown }>,
  fetchFn?: FetchLike
) {
  return waveBRequest<{
    attempt: QuizAttempt;
    autoGrade: AutoGradeSummary;
    answers: QuizAnswer[];
  }>(
    `/api/lms/quizzes/${encodeURIComponent(quizId)}/attempts/${encodeURIComponent(attemptId)}/submit`,
    {
      method: "POST",
      body: JSON.stringify(answers && answers.length > 0 ? { answers } : {}),
    },
    fetchFn
  );
}

export function gradeQuizAttemptApi(
  quizId: string,
  attemptId: string,
  body: {
    grades: Array<{
      questionId: string;
      pointsAwarded: number;
      isCorrect?: boolean;
      feedback?: string | null;
    }>;
    finalize?: boolean;
  },
  fetchFn?: FetchLike
) {
  return waveBRequest<{ attempt: QuizAttempt; answers: QuizAnswer[] }>(
    `/api/lms/quizzes/${encodeURIComponent(quizId)}/attempts/${encodeURIComponent(attemptId)}/grade`,
    { method: "POST", body: JSON.stringify(body) },
    fetchFn
  );
}

// ── Pillar 3: Progress Tracker API ──────────────────────────────────

export function getStaffCourseProgressApi(courseId: string, fetchFn?: FetchLike) {
  return waveBRequest<StaffCourseProgressSummary>(
    `/api/lms/courses/${encodeURIComponent(courseId)}/progress`,
    { method: "GET" },
    fetchFn
  );
}

export function getMyProgressApi(fetchFn?: FetchLike) {
  return waveBRequest<MyProgressSummary>(
    "/api/lms/my-progress",
    { method: "GET" },
    fetchFn
  );
}
