import {
  QUIZ_ATTEMPT_STATUSES,
  QUIZ_QUESTION_TYPES,
  QUIZ_STATUSES,
  type AutoGradeSummaryDto,
  type QuizAnswerDto,
  type QuizAttemptDto,
  type QuizAttemptStatus,
  type QuizDto,
  type QuizQuestionDto,
  type QuizQuestionKeyDto,
  type QuizQuestionType,
  type QuizStatus,
  type StudentLookup,
  type WaveBError,
  type WaveBResult,
} from "./types";
import { chunk, extractPgError, fetchAllPages, isUuid } from "./auth";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

/**
 * CRITICAL N1 CONSTANT (PR #896 v2 / migration 542):
 * Direct SELECT on lms_quiz_answers is column-scoped to ONLY these 6 columns
 * for the authenticated role. Every INSERT / UPSERT / UPDATE on lms_quiz_answers
 * MUST use .select(LMS_QUIZ_ANSWERS_SAFE_COLUMNS) (never .select() or .select("*"))
 * and every read of grading columns MUST query lms_quiz_answers_view.
 */
export const LMS_QUIZ_ANSWERS_SAFE_COLUMNS =
  "id, attempt_id, question_id, answer_json, created_at, updated_at" as const;

export const LMS_QUIZ_ANSWERS_VIEW_COLUMNS =
  "id, attempt_id, question_id, answer_json, is_correct, points_awarded, feedback, graded_by, graded_at, created_at, updated_at" as const;

const QUIZ_COLUMNS =
  "id, course_id, module_id, lesson_id, title, instructions, status, time_limit_minutes, max_attempts, passing_score_pct, shuffle_questions, show_answers_after_submit, due_at, created_by, created_at, updated_at";

const QUESTION_COLUMNS =
  "id, quiz_id, question_type, prompt, options_json, points, sort_order, created_by, created_at, updated_at";

const KEY_COLUMNS =
  "question_id, correct_answer_json, explanation, updated_by, created_at, updated_at";

const ATTEMPT_COLUMNS =
  "id, quiz_id, enrollment_id, student_user_id, attempt_no, status, started_at, submitted_at, score_points, max_points, percentage, passed, graded_by, graded_at, created_at, updated_at";

type DbQuizRow = {
  id: string;
  course_id: string;
  module_id: string | null;
  lesson_id: string | null;
  title: string;
  instructions: string | null;
  status: QuizStatus;
  time_limit_minutes: number | null;
  max_attempts: number | null;
  passing_score_pct: number | string | null;
  shuffle_questions: boolean;
  show_answers_after_submit: boolean;
  due_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

type DbQuestionRow = {
  id: string;
  quiz_id: string;
  question_type: QuizQuestionType;
  prompt: string;
  options_json: unknown[] | null;
  points: number | string;
  sort_order: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

type DbKeyRow = {
  question_id: string;
  correct_answer_json: unknown;
  explanation: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
};

type DbAttemptRow = {
  id: string;
  quiz_id: string;
  enrollment_id: string;
  student_user_id: string;
  attempt_no: number;
  status: QuizAttemptStatus;
  started_at: string;
  submitted_at: string | null;
  score_points: number | string | null;
  max_points: number | string | null;
  percentage: number | string | null;
  passed: boolean | null;
  graded_by: string | null;
  graded_at: string | null;
  created_at: string;
  updated_at: string;
};

type DbAnswerViewRow = {
  id: string;
  attempt_id: string;
  question_id: string;
  answer_json: unknown;
  is_correct: boolean | null;
  points_awarded: number | string | null;
  feedback: string | null;
  graded_by: string | null;
  graded_at: string | null;
  created_at: string;
  updated_at: string;
};

function toNum(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function mapQuiz(row: DbQuizRow): QuizDto {
  return {
    id: row.id,
    courseId: row.course_id,
    moduleId: row.module_id,
    lessonId: row.lesson_id,
    title: row.title,
    instructions: row.instructions,
    status: row.status,
    timeLimitMinutes: row.time_limit_minutes,
    maxAttempts: row.max_attempts,
    passingScorePct: toNum(row.passing_score_pct),
    shuffleQuestions: Boolean(row.shuffle_questions),
    showAnswersAfterSubmit: Boolean(row.show_answers_after_submit),
    dueAt: row.due_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapKey(row: DbKeyRow): QuizQuestionKeyDto {
  return {
    questionId: row.question_id,
    correctAnswerJson: row.correct_answer_json,
    explanation: row.explanation,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapQuestion(row: DbQuestionRow, key?: QuizQuestionKeyDto | null, includeKey = false): QuizQuestionDto {
  const dto: QuizQuestionDto = {
    id: row.id,
    quizId: row.quiz_id,
    questionType: row.question_type,
    prompt: row.prompt,
    optionsJson: Array.isArray(row.options_json) ? row.options_json : null,
    points: Number(row.points),
    sortOrder: row.sort_order,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (includeKey) {
    dto.answerKey = key ?? null;
  }
  return dto;
}

function mapAttempt(row: DbAttemptRow): QuizAttemptDto {
  return {
    id: row.id,
    quizId: row.quiz_id,
    enrollmentId: row.enrollment_id,
    studentUserId: row.student_user_id,
    attemptNo: row.attempt_no,
    status: row.status,
    startedAt: row.started_at,
    submittedAt: row.submitted_at,
    scorePoints: toNum(row.score_points),
    maxPoints: toNum(row.max_points),
    percentage: toNum(row.percentage),
    passed: row.passed,
    gradedBy: row.graded_by,
    gradedAt: row.graded_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapAnswer(row: DbAnswerViewRow): QuizAnswerDto {
  return {
    id: row.id,
    attemptId: row.attempt_id,
    questionId: row.question_id,
    answerJson: row.answer_json,
    isCorrect: row.is_correct ?? null,
    pointsAwarded: toNum(row.points_awarded),
    feedback: row.feedback ?? null,
    gradedBy: row.graded_by ?? null,
    gradedAt: row.graded_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function validateQuizFields(
  body: Record<string, unknown>,
  isCreate: boolean
): { ok: true; patch: Record<string, unknown> } | { ok: false; error: string } {
  const patch: Record<string, unknown> = {};

  if (isCreate || body.title !== undefined) {
    if (typeof body.title !== "string" || !body.title.trim() || body.title.trim().length > 200) {
      return { ok: false, error: "title is required (1-200 chars)" };
    }
    patch.title = body.title.trim();
  }

  if (body.instructions !== undefined) {
    if (body.instructions !== null && (typeof body.instructions !== "string" || body.instructions.length > 20_000)) {
      return { ok: false, error: "instructions must be a string up to 20,000 chars or null" };
    }
    patch.instructions = body.instructions === null ? null : (body.instructions as string).trim() || null;
  }

  if (body.moduleId !== undefined) {
    if (body.moduleId !== null && !isUuid(body.moduleId as string)) {
      return { ok: false, error: "moduleId must be a valid UUID or null" };
    }
    patch.module_id = body.moduleId;
  }

  if (body.lessonId !== undefined) {
    if (body.lessonId !== null && !isUuid(body.lessonId as string)) {
      return { ok: false, error: "lessonId must be a valid UUID or null" };
    }
    patch.lesson_id = body.lessonId;
  }

  if (body.status !== undefined) {
    if (typeof body.status !== "string" || !QUIZ_STATUSES.includes(body.status as QuizStatus)) {
      return { ok: false, error: `status must be one of: ${QUIZ_STATUSES.join(", ")}` };
    }
    patch.status = body.status;
  }

  if (body.timeLimitMinutes !== undefined) {
    if (
      body.timeLimitMinutes !== null &&
      (typeof body.timeLimitMinutes !== "number" ||
        !Number.isInteger(body.timeLimitMinutes) ||
        body.timeLimitMinutes <= 0)
    ) {
      return { ok: false, error: "timeLimitMinutes must be a positive integer or null" };
    }
    patch.time_limit_minutes = body.timeLimitMinutes;
  }

  if (body.maxAttempts !== undefined) {
    if (
      body.maxAttempts !== null &&
      (typeof body.maxAttempts !== "number" ||
        !Number.isInteger(body.maxAttempts) ||
        body.maxAttempts <= 0)
    ) {
      return { ok: false, error: "maxAttempts must be a positive integer or null" };
    }
    patch.max_attempts = body.maxAttempts;
  }

  if (body.passingScorePct !== undefined) {
    if (
      body.passingScorePct !== null &&
      (typeof body.passingScorePct !== "number" ||
        !Number.isFinite(body.passingScorePct) ||
        body.passingScorePct < 0 ||
        body.passingScorePct > 100)
    ) {
      return { ok: false, error: "passingScorePct must be a number 0..100 or null" };
    }
    patch.passing_score_pct = body.passingScorePct;
  }

  if (body.shuffleQuestions !== undefined) {
    if (typeof body.shuffleQuestions !== "boolean") {
      return { ok: false, error: "shuffleQuestions must be a boolean" };
    }
    patch.shuffle_questions = body.shuffleQuestions;
  }

  if (body.showAnswersAfterSubmit !== undefined) {
    if (typeof body.showAnswersAfterSubmit !== "boolean") {
      return { ok: false, error: "showAnswersAfterSubmit must be a boolean" };
    }
    patch.show_answers_after_submit = body.showAnswersAfterSubmit;
  }

  if (body.dueAt !== undefined) {
    if (body.dueAt !== null) {
      if (typeof body.dueAt !== "string" || Number.isNaN(Date.parse(body.dueAt))) {
        return { ok: false, error: "dueAt must be an ISO timestamp string or null" };
      }
    }
    patch.due_at = body.dueAt;
  }

  return { ok: true, patch };
}

// ── Quiz CRUD ────────────────────────────────────────────────────────

export async function listCourseQuizzes(
  supabase: Client,
  courseId: string,
  options: { isStaff: boolean; moduleId?: string | null; lessonId?: string | null; status?: string | null }
): Promise<WaveBResult<{ courseId: string; quizzes: QuizDto[] }>> {
  const page = await fetchAllPages<DbQuizRow>((from, to) => {
    let q = supabase
      .from("lms_quizzes")
      .select(QUIZ_COLUMNS)
      .eq("course_id", courseId)
      .order("created_at", { ascending: true });
    if (!options.isStaff) q = q.eq("status", "published");
    else if (options.status && QUIZ_STATUSES.includes(options.status as QuizStatus)) {
      q = q.eq("status", options.status);
    }
    if (options.moduleId) q = q.eq("module_id", options.moduleId);
    if (options.lessonId) q = q.eq("lesson_id", options.lessonId);
    return q.range(from, to);
  });
  if (page.error) return { status: "error", error: page.error };
  return { status: "ok", data: { courseId, quizzes: page.data.map(mapQuiz) } };
}

export async function getQuizWithQuestions(
  supabase: Client,
  quizId: string,
  options: { includeAnswerKeys: boolean }
): Promise<WaveBResult<{ quiz: QuizDto; questions: QuizQuestionDto[] }>> {
  const { data: quizRow, error: quizErr } = await supabase
    .from("lms_quizzes")
    .select(QUIZ_COLUMNS)
    .eq("id", quizId)
    .maybeSingle();
  if (quizErr) return { status: "error", error: extractPgError(quizErr) };
  if (!quizRow) return { status: "not_found", message: "Quiz not found" };

  const { data: qRows, error: qErr } = await supabase
    .from("lms_quiz_questions")
    .select(QUESTION_COLUMNS)
    .eq("quiz_id", quizId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (qErr) return { status: "error", error: extractPgError(qErr) };

  const questions = (qRows ?? []) as DbQuestionRow[];
  const keysByQuestionId = new Map<string, QuizQuestionKeyDto>();

  // Only authorized staff/graders ever read lms_quiz_question_keys
  if (options.includeAnswerKeys && questions.length > 0) {
    for (const part of chunk(questions.map((q) => q.id), 200)) {
      const { data: kRows, error: kErr } = await supabase
        .from("lms_quiz_question_keys")
        .select(KEY_COLUMNS)
        .in("question_id", part);
      if (kErr) return { status: "error", error: extractPgError(kErr) };
      for (const k of (kRows ?? []) as DbKeyRow[]) {
        keysByQuestionId.set(k.question_id, mapKey(k));
      }
    }
  }

  return {
    status: "ok",
    data: {
      quiz: mapQuiz(quizRow as DbQuizRow),
      questions: questions.map((q) =>
        mapQuestion(
          q,
          options.includeAnswerKeys ? (keysByQuestionId.get(q.id) ?? null) : undefined,
          options.includeAnswerKeys
        )
      ),
    },
  };
}

export async function createCourseQuiz(
  supabase: Client,
  courseId: string,
  body: Record<string, unknown>
): Promise<WaveBResult<QuizDto>> {
  const valid = validateQuizFields(body, true);
  if (!valid.ok) return { status: "bad_request", message: valid.error };

  const { data, error } = await supabase
    .from("lms_quizzes")
    .insert({
      course_id: courseId,
      status: "draft",
      shuffle_questions: false,
      show_answers_after_submit: false,
      ...valid.patch,
    })
    .select(QUIZ_COLUMNS)
    .single();
  if (error) return { status: "error", error: extractPgError(error) };
  return { status: "ok", data: mapQuiz(data as DbQuizRow) };
}

export async function updateQuiz(
  supabase: Client,
  quizId: string,
  body: Record<string, unknown>
): Promise<WaveBResult<QuizDto>> {
  const valid = validateQuizFields(body, false);
  if (!valid.ok) return { status: "bad_request", message: valid.error };
  if (Object.keys(valid.patch).length === 0) {
    return { status: "bad_request", message: "No updatable fields provided" };
  }

  const { data, error } = await supabase
    .from("lms_quizzes")
    .update(valid.patch)
    .eq("id", quizId)
    .select(QUIZ_COLUMNS)
    .maybeSingle();
  if (error) return { status: "error", error: extractPgError(error) };
  if (!data) return { status: "not_found", message: "Quiz not found" };
  return { status: "ok", data: mapQuiz(data as DbQuizRow) };
}

export async function deleteQuiz(
  supabase: Client,
  quizId: string
): Promise<WaveBResult<{ deleted: true; id: string }>> {
  const { error } = await supabase.from("lms_quizzes").delete().eq("id", quizId);
  if (error) return { status: "error", error: extractPgError(error) };
  return { status: "ok", data: { deleted: true, id: quizId } };
}

// ── Quiz Questions & Answer Keys CRUD ────────────────────────────────

export async function createQuizQuestion(
  supabase: Client,
  quizId: string,
  body: Record<string, unknown>
): Promise<WaveBResult<QuizQuestionDto>> {
  const qType = body.questionType;
  if (typeof qType !== "string" || !QUIZ_QUESTION_TYPES.includes(qType as QuizQuestionType)) {
    return {
      status: "bad_request",
      message: `questionType must be one of: ${QUIZ_QUESTION_TYPES.join(", ")}`,
    };
  }
  if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 10_000) {
    return { status: "bad_request", message: "prompt is required (1-10,000 chars)" };
  }

  let optionsJson: unknown[] | null = null;
  if (qType === "multiple_choice" || qType === "multi_select") {
    if (!Array.isArray(body.optionsJson) || body.optionsJson.length < 2) {
      return {
        status: "bad_request",
        message: "optionsJson must be an array with at least 2 options for choice questions",
      };
    }
    optionsJson = body.optionsJson;
  } else if (body.optionsJson !== undefined && body.optionsJson !== null) {
    if (!Array.isArray(body.optionsJson)) {
      return { status: "bad_request", message: "optionsJson must be an array or null" };
    }
    optionsJson = body.optionsJson;
  }

  const points = body.points === undefined ? 1 : body.points;
  if (typeof points !== "number" || !Number.isFinite(points) || points <= 0) {
    return { status: "bad_request", message: "points must be a positive number" };
  }

  let sortOrder: number;
  if (typeof body.sortOrder === "number" && Number.isInteger(body.sortOrder) && body.sortOrder >= 0) {
    sortOrder = body.sortOrder;
  } else {
    const { data: siblings, error: sibErr } = await supabase
      .from("lms_quiz_questions")
      .select("sort_order")
      .eq("quiz_id", quizId)
      .order("sort_order", { ascending: false })
      .limit(1);
    if (sibErr) return { status: "error", error: extractPgError(sibErr) };
    const maxOrder = (siblings as Array<{ sort_order: number }> | null)?.[0]?.sort_order;
    sortOrder = typeof maxOrder === "number" ? maxOrder + 1 : 0;
  }

  const { data: qRow, error: qErr } = await supabase
    .from("lms_quiz_questions")
    .insert({
      quiz_id: quizId,
      question_type: qType,
      prompt: body.prompt.trim(),
      options_json: optionsJson,
      points,
      sort_order: sortOrder,
    })
    .select(QUESTION_COLUMNS)
    .single();
  if (qErr) return { status: "error", error: extractPgError(qErr) };

  let keyDto: QuizQuestionKeyDto | null = null;
  if (body.correctAnswerJson !== undefined) {
    const explanation =
      typeof body.explanation === "string" ? body.explanation.trim() || null : null;
    const { data: kRow, error: kErr } = await supabase
      .from("lms_quiz_question_keys")
      .upsert(
        {
          question_id: (qRow as DbQuestionRow).id,
          correct_answer_json: body.correctAnswerJson,
          explanation,
        },
        { onConflict: "question_id" }
      )
      .select(KEY_COLUMNS)
      .single();
    if (kErr) return { status: "error", error: extractPgError(kErr) };
    keyDto = mapKey(kRow as DbKeyRow);
  }

  return { status: "ok", data: mapQuestion(qRow as DbQuestionRow, keyDto, true) };
}

export async function updateQuizQuestion(
  supabase: Client,
  quizId: string,
  questionId: string,
  body: Record<string, unknown>
): Promise<WaveBResult<QuizQuestionDto>> {
  const { data: existing, error: fetchErr } = await supabase
    .from("lms_quiz_questions")
    .select(QUESTION_COLUMNS)
    .eq("id", questionId)
    .eq("quiz_id", quizId)
    .maybeSingle();
  if (fetchErr) return { status: "error", error: extractPgError(fetchErr) };
  if (!existing) return { status: "not_found", message: "Question not found" };

  const current = existing as DbQuestionRow;
  const patch: Record<string, unknown> = {};

  const nextType = (body.questionType ?? current.question_type) as QuizQuestionType;
  if (body.questionType !== undefined) {
    if (!QUIZ_QUESTION_TYPES.includes(nextType)) {
      return { status: "bad_request", message: "Invalid questionType" };
    }
    patch.question_type = nextType;
  }

  if (body.prompt !== undefined) {
    if (typeof body.prompt !== "string" || !body.prompt.trim() || body.prompt.length > 10_000) {
      return { status: "bad_request", message: "prompt must be 1-10,000 chars" };
    }
    patch.prompt = body.prompt.trim();
  }

  if (body.optionsJson !== undefined || body.questionType !== undefined) {
    const nextOptions = body.optionsJson !== undefined ? body.optionsJson : current.options_json;
    if (nextType === "multiple_choice" || nextType === "multi_select") {
      if (!Array.isArray(nextOptions) || nextOptions.length < 2) {
        return {
          status: "bad_request",
          message: "Choice questions require optionsJson with at least 2 options",
        };
      }
      patch.options_json = nextOptions;
    } else if (body.optionsJson !== undefined) {
      if (nextOptions !== null && !Array.isArray(nextOptions)) {
        return { status: "bad_request", message: "optionsJson must be an array or null" };
      }
      patch.options_json = nextOptions;
    }
  }

  if (body.points !== undefined) {
    if (typeof body.points !== "number" || !Number.isFinite(body.points) || body.points <= 0) {
      return { status: "bad_request", message: "points must be a positive number" };
    }
    patch.points = body.points;
  }

  if (body.sortOrder !== undefined) {
    if (typeof body.sortOrder !== "number" || !Number.isInteger(body.sortOrder) || body.sortOrder < 0) {
      return { status: "bad_request", message: "sortOrder must be a non-negative integer" };
    }
    patch.sort_order = body.sortOrder;
  }

  let updatedRow = current;
  if (Object.keys(patch).length > 0) {
    const { data, error } = await supabase
      .from("lms_quiz_questions")
      .update(patch)
      .eq("id", questionId)
      .eq("quiz_id", quizId)
      .select(QUESTION_COLUMNS)
      .single();
    if (error) return { status: "error", error: extractPgError(error) };
    updatedRow = data as DbQuestionRow;
  }

  let keyDto: QuizQuestionKeyDto | null = null;
  if (body.correctAnswerJson !== undefined || body.explanation !== undefined) {
    const { data: existingKey } = await supabase
      .from("lms_quiz_question_keys")
      .select(KEY_COLUMNS)
      .eq("question_id", questionId)
      .maybeSingle();

    const nextCorrect =
      body.correctAnswerJson !== undefined
        ? body.correctAnswerJson
        : (existingKey as DbKeyRow | null)?.correct_answer_json;

    if (nextCorrect === undefined) {
      return {
        status: "bad_request",
        message: "correctAnswerJson is required when creating an answer key",
      };
    }

    const nextExplanation =
      body.explanation !== undefined
        ? typeof body.explanation === "string"
          ? body.explanation.trim() || null
          : null
        : ((existingKey as DbKeyRow | null)?.explanation ?? null);

    const { data: kRow, error: kErr } = await supabase
      .from("lms_quiz_question_keys")
      .upsert(
        {
          question_id: questionId,
          correct_answer_json: nextCorrect,
          explanation: nextExplanation,
        },
        { onConflict: "question_id" }
      )
      .select(KEY_COLUMNS)
      .single();
    if (kErr) return { status: "error", error: extractPgError(kErr) };
    keyDto = mapKey(kRow as DbKeyRow);
  } else {
    const { data: existingKey } = await supabase
      .from("lms_quiz_question_keys")
      .select(KEY_COLUMNS)
      .eq("question_id", questionId)
      .maybeSingle();
    if (existingKey) keyDto = mapKey(existingKey as DbKeyRow);
  }

  return { status: "ok", data: mapQuestion(updatedRow, keyDto, true) };
}

export async function deleteQuizQuestion(
  supabase: Client,
  quizId: string,
  questionId: string
): Promise<WaveBResult<{ deleted: true; id: string }>> {
  const { error } = await supabase
    .from("lms_quiz_questions")
    .delete()
    .eq("id", questionId)
    .eq("quiz_id", quizId);
  if (error) return { status: "error", error: extractPgError(error) };
  return { status: "ok", data: { deleted: true, id: questionId } };
}

// ── Quiz Attempts, Answers (N1 Safe), Auto & Manual Grading ──────────

export async function listQuizAttempts(
  supabase: Client,
  quizId: string,
  options: {
    isStaff: boolean;
    studentUserId: string;
    statusFilter?: string | null;
    needsGrading?: boolean;
    studentLookup?: StudentLookup;
  }
): Promise<WaveBResult<{ quizId: string; attempts: QuizAttemptDto[] }>> {
  const page = await fetchAllPages<DbAttemptRow>((from, to) => {
    let q = supabase
      .from("lms_quiz_attempts")
      .select(ATTEMPT_COLUMNS)
      .eq("quiz_id", quizId)
      .order("created_at", { ascending: false });

    if (!options.isStaff) {
      q = q.eq("student_user_id", options.studentUserId);
    } else if (options.needsGrading) {
      q = q.eq("status", "submitted");
    } else if (
      options.statusFilter &&
      QUIZ_ATTEMPT_STATUSES.includes(options.statusFilter as QuizAttemptStatus)
    ) {
      q = q.eq("status", options.statusFilter);
    }
    return q.range(from, to);
  });
  if (page.error) return { status: "error", error: page.error };

  const attempts = page.data.map(mapAttempt);

  if (options.isStaff && options.studentLookup && attempts.length > 0) {
    const profiles = await options.studentLookup(attempts.map((a) => a.studentUserId));
    for (const attempt of attempts) {
      const profile = profiles.get(attempt.studentUserId);
      if (profile) attempt.student = profile;
    }
  }

  return { status: "ok", data: { quizId, attempts } };
}

export async function startQuizAttempt(
  supabase: Client,
  params: { quizId: string; enrollmentId: string; studentUserId: string }
): Promise<WaveBResult<QuizAttemptDto>> {
  const { quizId, enrollmentId, studentUserId } = params;

  const { data: quizRow, error: quizErr } = await supabase
    .from("lms_quizzes")
    .select(QUIZ_COLUMNS)
    .eq("id", quizId)
    .maybeSingle();
  if (quizErr) return { status: "error", error: extractPgError(quizErr) };
  if (!quizRow) return { status: "not_found", message: "Quiz not found" };

  const quiz = quizRow as DbQuizRow;
  if (quiz.status !== "published") {
    return { status: "forbidden", message: "Quiz is not published" };
  }
  if (quiz.due_at && Date.now() > Date.parse(quiz.due_at)) {
    return { status: "bad_request", message: "Quiz due date has passed" };
  }

  const { data: existingAttempts, error: attErr } = await supabase
    .from("lms_quiz_attempts")
    .select("id, attempt_no, status")
    .eq("quiz_id", quizId)
    .eq("enrollment_id", enrollmentId)
    .order("attempt_no", { ascending: false });
  if (attErr) return { status: "error", error: extractPgError(attErr) };

  const prior = (existingAttempts ?? []) as Array<{
    id: string;
    attempt_no: number;
    status: QuizAttemptStatus;
  }>;

  if (prior.some((a) => a.status === "in_progress")) {
    return {
      status: "conflict",
      message: "You already have an in-progress attempt for this quiz",
    };
  }
  if (quiz.max_attempts !== null && prior.length >= quiz.max_attempts) {
    return {
      status: "bad_request",
      message: `Maximum attempts (${quiz.max_attempts}) reached for this quiz`,
    };
  }

  const nextAttemptNo = prior.length > 0 ? prior[0].attempt_no + 1 : 1;

  const { data: inserted, error: insErr } = await supabase
    .from("lms_quiz_attempts")
    .insert({
      quiz_id: quizId,
      enrollment_id: enrollmentId,
      student_user_id: studentUserId,
      attempt_no: nextAttemptNo,
      status: "in_progress",
    })
    .select(ATTEMPT_COLUMNS)
    .single();
  if (insErr) return { status: "error", error: extractPgError(insErr) };

  return { status: "ok", data: mapAttempt(inserted as DbAttemptRow) };
}

/**
 * Reads an attempt and its answers EXCLUSIVELY from lms_quiz_answers_view (N1 rule).
 * Students only see grading columns when show_answers_after_submit = true and submitted.
 */
export async function getQuizAttemptDetail(
  supabase: Client,
  quizId: string,
  attemptId: string,
  options: { isStaff: boolean; studentUserId: string; studentLookup?: StudentLookup }
): Promise<WaveBResult<{ attempt: QuizAttemptDto; answers: QuizAnswerDto[] }>> {
  const { data: attemptRow, error: attErr } = await supabase
    .from("lms_quiz_attempts")
    .select(ATTEMPT_COLUMNS)
    .eq("id", attemptId)
    .eq("quiz_id", quizId)
    .maybeSingle();
  if (attErr) return { status: "error", error: extractPgError(attErr) };
  if (!attemptRow) return { status: "not_found", message: "Attempt not found" };

  const attempt = mapAttempt(attemptRow as DbAttemptRow);
  if (!options.isStaff && attempt.studentUserId !== options.studentUserId) {
    return { status: "forbidden", message: "Not authorized to view this attempt" };
  }

  if (options.isStaff && options.studentLookup) {
    const profiles = await options.studentLookup([attempt.studentUserId]);
    const profile = profiles.get(attempt.studentUserId);
    if (profile) attempt.student = profile;
  }

  // N1: ALWAYS read from lms_quiz_answers_view, NEVER from base lms_quiz_answers
  const { data: answerRows, error: ansErr } = await supabase
    .from("lms_quiz_answers_view")
    .select(LMS_QUIZ_ANSWERS_VIEW_COLUMNS)
    .eq("attempt_id", attemptId)
    .order("created_at", { ascending: true });
  if (ansErr) return { status: "error", error: extractPgError(ansErr) };

  return {
    status: "ok",
    data: {
      attempt,
      answers: ((answerRows ?? []) as DbAnswerViewRow[]).map(mapAnswer),
    },
  };
}

export type AnswerInputItem = {
  questionId: string;
  answerJson: unknown;
};

function parseAnswerInputs(
  raw: unknown
): { ok: true; items: AnswerInputItem[] } | { ok: false; error: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: "answers must be a non-empty array" };
  }
  if (raw.length > 500) {
    return { ok: false, error: "Too many answers in a single request (max 500)" };
  }
  const seen = new Set<string>();
  const items: AnswerInputItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") {
      return { ok: false, error: "Each answer must be an object with questionId and answerJson" };
    }
    const e = entry as Record<string, unknown>;
    if (!isUuid(e.questionId as string)) {
      return { ok: false, error: "Each answer must have a valid UUID questionId" };
    }
    if (e.answerJson === undefined) {
      return { ok: false, error: "Each answer must include answerJson" };
    }
    if (seen.has(e.questionId as string)) {
      return { ok: false, error: "Duplicate questionId in answers" };
    }
    seen.add(e.questionId as string);
    items.push({ questionId: e.questionId as string, answerJson: e.answerJson });
  }
  return { ok: true, items };
}

/**
 * Student saves answers for an in-progress attempt.
 * N1: Uses .select(LMS_QUIZ_ANSWERS_SAFE_COLUMNS) — NEVER .select("*") or bare .select().
 */
export async function saveQuizAttemptAnswers(
  supabase: Client,
  params: {
    quizId: string;
    attemptId: string;
    studentUserId: string;
    rawAnswers: unknown;
  }
): Promise<WaveBResult<{ attemptId: string; saved: Array<{ id: string; questionId: string; answerJson: unknown; updatedAt: string }> }>> {
  const parsed = parseAnswerInputs(params.rawAnswers);
  if (!parsed.ok) return { status: "bad_request", message: parsed.error };

  const { data: attemptRow, error: attErr } = await supabase
    .from("lms_quiz_attempts")
    .select("id, quiz_id, student_user_id, status, submitted_at")
    .eq("id", params.attemptId)
    .eq("quiz_id", params.quizId)
    .maybeSingle();
  if (attErr) return { status: "error", error: extractPgError(attErr) };
  if (!attemptRow) return { status: "not_found", message: "Attempt not found" };
  if (attemptRow.student_user_id !== params.studentUserId) {
    return { status: "forbidden", message: "You can only save answers on your own attempt" };
  }
  if (attemptRow.status !== "in_progress" || attemptRow.submitted_at !== null) {
    return { status: "conflict", message: "Attempt has already been submitted" };
  }

  // Verify every question belongs to this quiz
  const { data: qRows, error: qErr } = await supabase
    .from("lms_quiz_questions")
    .select("id")
    .eq("quiz_id", params.quizId);
  if (qErr) return { status: "error", error: extractPgError(qErr) };
  const validQuestionIds = new Set(((qRows ?? []) as Array<{ id: string }>).map((q) => q.id));
  for (const item of parsed.items) {
    if (!validQuestionIds.has(item.questionId)) {
      return { status: "bad_request", message: `Question ${item.questionId} does not belong to this quiz` };
    }
  }

  const upsertPayload = parsed.items.map((item) => ({
    attempt_id: params.attemptId,
    question_id: item.questionId,
    answer_json: item.answerJson,
  }));

  // N1: explicit safe column list ONLY (never .select() or .select("*"))
  const { data: savedRows, error: saveErr } = await supabase
    .from("lms_quiz_answers")
    .upsert(upsertPayload, { onConflict: "attempt_id,question_id" })
    .select(LMS_QUIZ_ANSWERS_SAFE_COLUMNS);
  if (saveErr) return { status: "error", error: extractPgError(saveErr) };

  const saved = ((savedRows ?? []) as Array<{
    id: string;
    attempt_id: string;
    question_id: string;
    answer_json: unknown;
    updated_at: string;
  }>).map((r) => ({
    id: r.id,
    questionId: r.question_id,
    answerJson: r.answer_json,
    updatedAt: r.updated_at,
  }));

  return { status: "ok", data: { attemptId: params.attemptId, saved } };
}

/**
 * Student submits an in-progress attempt and runs mig 542's lms_auto_grade_quiz_attempt RPC.
 * Optionally persists a final batch of answers before submitting.
 * Reads returned answers EXCLUSIVELY from lms_quiz_answers_view (N1).
 */
export async function submitQuizAttempt(
  supabase: Client,
  params: {
    quizId: string;
    attemptId: string;
    studentUserId: string;
    rawAnswers?: unknown;
  }
): Promise<
  WaveBResult<{
    attempt: QuizAttemptDto;
    autoGrade: AutoGradeSummaryDto;
    answers: QuizAnswerDto[];
  }>
> {
  if (params.rawAnswers !== undefined) {
    const saveRes = await saveQuizAttemptAnswers(supabase, {
      quizId: params.quizId,
      attemptId: params.attemptId,
      studentUserId: params.studentUserId,
      rawAnswers: params.rawAnswers,
    });
    if (saveRes.status !== "ok") return saveRes;
  }

  const { data: attemptRow, error: attErr } = await supabase
    .from("lms_quiz_attempts")
    .select(ATTEMPT_COLUMNS)
    .eq("id", params.attemptId)
    .eq("quiz_id", params.quizId)
    .maybeSingle();
  if (attErr) return { status: "error", error: extractPgError(attErr) };
  if (!attemptRow) return { status: "not_found", message: "Attempt not found" };
  if (attemptRow.student_user_id !== params.studentUserId) {
    return { status: "forbidden", message: "You can only submit your own attempt" };
  }
  if (attemptRow.status !== "in_progress") {
    return { status: "conflict", message: "Attempt has already been submitted" };
  }

  // Transition in_progress -> submitted (542 guard trigger pins submitted_at to server now())
  const { error: subErr } = await supabase
    .from("lms_quiz_attempts")
    .update({ status: "submitted", submitted_at: new Date().toISOString() })
    .eq("id", params.attemptId)
    .eq("quiz_id", params.quizId)
    .select(ATTEMPT_COLUMNS)
    .single();
  if (subErr) {
    const pgErr = extractPgError(subErr);
    if (isQuizTimeLimitError(pgErr)) {
      return { status: "time_limit_exceeded", message: QUIZ_TIME_LIMIT_EXCEEDED_MESSAGE };
    }
    return { status: "error", error: pgErr };
  }

  // Run 542 SECURITY DEFINER auto-grading RPC
  const { data: agRaw, error: agErr } = await supabase.rpc("lms_auto_grade_quiz_attempt", {
    p_attempt_id: params.attemptId,
  });
  if (agErr) return { status: "error", error: extractPgError(agErr) };

  const ag = (agRaw ?? {}) as Record<string, unknown>;
  const autoGrade: AutoGradeSummaryDto = {
    attemptId: String(ag.attempt_id ?? params.attemptId),
    status: (ag.status as QuizAttemptStatus) ?? "submitted",
    scorePoints: Number(ag.score_points ?? 0),
    maxPoints: Number(ag.max_points ?? 0),
    percentage: Number(ag.percentage ?? 0),
    passed: typeof ag.passed === "boolean" ? ag.passed : null,
    autoGradedCount: Number(ag.auto_graded_count ?? 0),
    pendingManualCount: Number(ag.pending_manual_count ?? 0),
  };

  // Reload updated attempt and gated answers from lms_quiz_answers_view (N1)
  const [reloadedAtt, viewAnswers] = await Promise.all([
    supabase
      .from("lms_quiz_attempts")
      .select(ATTEMPT_COLUMNS)
      .eq("id", params.attemptId)
      .single(),
    supabase
      .from("lms_quiz_answers_view")
      .select(LMS_QUIZ_ANSWERS_VIEW_COLUMNS)
      .eq("attempt_id", params.attemptId)
      .order("created_at", { ascending: true }),
  ]);
  if (reloadedAtt.error) return { status: "error", error: extractPgError(reloadedAtt.error) };
  if (viewAnswers.error) return { status: "error", error: extractPgError(viewAnswers.error) };

  return {
    status: "ok",
    data: {
      attempt: mapAttempt(reloadedAtt.data as DbAttemptRow),
      autoGrade,
      answers: ((viewAnswers.data ?? []) as DbAnswerViewRow[]).map(mapAnswer),
    },
  };
}

/**
 * Staff manually grades one or more answers (e.g., short_answer or overrides)
 * and finalizes/recomputes the attempt's total score and status.
 * N1: Updates lms_quiz_answers with .select(LMS_QUIZ_ANSWERS_SAFE_COLUMNS) and
 * reads all graded scores back from lms_quiz_answers_view.
 */
export async function gradeQuizAttempt(
  supabase: Client,
  params: {
    quizId: string;
    attemptId: string;
    graderUserId: string;
    isAdmin: boolean;
    body: Record<string, unknown>;
    /**
     * Service-role client, used ONLY to insert a graded placeholder row for a
     * question the student left blank (542 lets only the attempt student insert
     * answers, and only while in_progress). Callers must authorize canGrade first.
     */
    adminClient?: Client;
  }
): Promise<
  WaveBResult<{
    attempt: QuizAttemptDto;
    answers: QuizAnswerDto[];
    pendingManualCount: number;
    pendingQuestionIds: string[];
    finalized: boolean;
  }>
> {
  const { quizId, attemptId, graderUserId, isAdmin, body } = params;

  const [quizRes, attemptRes, questionsRes] = await Promise.all([
    supabase.from("lms_quizzes").select(QUIZ_COLUMNS).eq("id", quizId).maybeSingle(),
    supabase
      .from("lms_quiz_attempts")
      .select(ATTEMPT_COLUMNS)
      .eq("id", attemptId)
      .eq("quiz_id", quizId)
      .maybeSingle(),
    supabase
      .from("lms_quiz_questions")
      .select("id, points, question_type")
      .eq("quiz_id", quizId),
  ]);

  if (quizRes.error) return { status: "error", error: extractPgError(quizRes.error) };
  if (attemptRes.error) return { status: "error", error: extractPgError(attemptRes.error) };
  if (questionsRes.error) return { status: "error", error: extractPgError(questionsRes.error) };
  if (!quizRes.data) return { status: "not_found", message: "Quiz not found" };
  if (!attemptRes.data) return { status: "not_found", message: "Attempt not found" };

  const quiz = quizRes.data as DbQuizRow;
  const attempt = attemptRes.data as DbAttemptRow;

  if (!isAdmin && attempt.student_user_id === graderUserId) {
    return { status: "forbidden", message: "Graders cannot grade their own quiz attempt" };
  }
  if (!attempt.submitted_at || attempt.status === "in_progress") {
    return { status: "bad_request", message: "Attempt must be submitted before grading" };
  }

  const pointsByQuestion = new Map<string, number>();
  const typeByQuestion = new Map<string, QuizQuestionType>();
  let totalMaxPoints = 0;
  for (const q of (questionsRes.data ?? []) as Array<{
    id: string;
    points: number | string;
    question_type?: QuizQuestionType;
  }>) {
    const pts = Number(q.points);
    pointsByQuestion.set(q.id, pts);
    if (q.question_type) typeByQuestion.set(q.id, q.question_type);
    totalMaxPoints += pts;
  }

  const grades = body.grades;
  if (grades !== undefined) {
    if (!Array.isArray(grades)) {
      return { status: "bad_request", message: "grades must be an array" };
    }
    const nowIso = new Date().toISOString();
    // Validate every entry before writing anything, so a bad entry never leaves
    // a partially applied grade batch behind.
    const parsedGrades: Array<{
      questionId: string;
      pointsAwarded: number;
      isCorrect: boolean;
      feedback: string | null;
    }> = [];
    for (const entry of grades) {
      if (!entry || typeof entry !== "object") {
        return { status: "bad_request", message: "Each grade entry must be an object" };
      }
      const g = entry as Record<string, unknown>;
      const questionId = g.questionId;
      if (!isUuid(questionId as string) || !pointsByQuestion.has(questionId as string)) {
        return { status: "bad_request", message: "Each grade must reference a valid questionId in this quiz" };
      }
      const maxPts = pointsByQuestion.get(questionId as string) ?? 0;
      const pointsAwarded = g.pointsAwarded;
      if (
        typeof pointsAwarded !== "number" ||
        !Number.isFinite(pointsAwarded) ||
        pointsAwarded < 0 ||
        pointsAwarded > maxPts
      ) {
        return {
          status: "bad_request",
          message: `pointsAwarded for question ${questionId} must be between 0 and ${maxPts}`,
        };
      }
      const isCorrect =
        typeof g.isCorrect === "boolean" ? g.isCorrect : pointsAwarded >= maxPts;
      const feedback =
        g.feedback === undefined || g.feedback === null
          ? null
          : typeof g.feedback === "string"
            ? g.feedback.trim() || null
            : null;

      parsedGrades.push({
        questionId: questionId as string,
        pointsAwarded,
        isCorrect,
        feedback,
      });
    }

    for (const g of parsedGrades) {
      const gradePatch = {
        is_correct: g.isCorrect,
        points_awarded: g.pointsAwarded,
        feedback: g.feedback,
        graded_by: graderUserId,
        graded_at: nowIso,
      };
      // N1: explicit safe columns on UPDATE (never .select() or .select("*"))
      const { data: updRows, error: updErr } = await supabase
        .from("lms_quiz_answers")
        .update(gradePatch)
        .eq("attempt_id", attemptId)
        .eq("question_id", g.questionId)
        .select(LMS_QUIZ_ANSWERS_SAFE_COLUMNS);
      if (updErr) return { status: "error", error: extractPgError(updErr) };

      if (!Array.isArray(updRows) || updRows.length === 0) {
        // PR #906 S2: the student left this question blank, so no answer row
        // exists and the UPDATE matched nothing. Insert a graded blank row so
        // the grade is recorded instead of silently dropped.
        if (!params.adminClient) {
          return {
            status: "conflict",
            message: `Question ${g.questionId} has no answer from the student and could not be graded. Please try again or contact an administrator.`,
          };
        }
        // N1: explicit safe columns on INSERT ... RETURNING (never .select("*"))
        const { data: insRows, error: insErr } = await params.adminClient
          .from("lms_quiz_answers")
          .insert({ attempt_id: attemptId, question_id: g.questionId, answer_json: null, ...gradePatch })
          .select(LMS_QUIZ_ANSWERS_SAFE_COLUMNS);
        if (insErr) {
          const pgErr = extractPgError(insErr);
          if (pgErr.code === "23505") {
            // Row appeared concurrently: grade it with the session client.
            const { data: retryRows, error: retryErr } = await supabase
              .from("lms_quiz_answers")
              .update(gradePatch)
              .eq("attempt_id", attemptId)
              .eq("question_id", g.questionId)
              .select(LMS_QUIZ_ANSWERS_SAFE_COLUMNS);
            if (retryErr) return { status: "error", error: extractPgError(retryErr) };
            if (!Array.isArray(retryRows) || retryRows.length === 0) {
              return {
                status: "conflict",
                message: `Grade for question ${g.questionId} could not be saved. Please reload and try again.`,
              };
            }
            continue;
          }
          return { status: "error", error: pgErr };
        }
        if (!Array.isArray(insRows) || insRows.length === 0) {
          return {
            status: "conflict",
            message: `Grade for question ${g.questionId} could not be saved. Please reload and try again.`,
          };
        }
      }
    }
  }

  // Re-read all answers from lms_quiz_answers_view (N1) to compute final score
  const { data: viewRows, error: viewErr } = await supabase
    .from("lms_quiz_answers_view")
    .select(LMS_QUIZ_ANSWERS_VIEW_COLUMNS)
    .eq("attempt_id", attemptId)
    .order("created_at", { ascending: true });
  if (viewErr) return { status: "error", error: extractPgError(viewErr) };

  const answers = ((viewRows ?? []) as DbAnswerViewRow[]).map(mapAnswer);
  const scorePoints =
    Math.round(answers.reduce((sum, a) => sum + (a.pointsAwarded ?? 0), 0) * 100) / 100;
  const maxPoints = Math.round(totalMaxPoints * 100) / 100;
  const percentage =
    maxPoints > 0 ? Math.round((scorePoints / maxPoints) * 10000) / 100 : 0;
  const passingPct = toNum(quiz.passing_score_pct);
  const passed = passingPct !== null ? percentage >= passingPct : null;

  // PR #906 S1: never finalize while a manual question is still ungraded.
  // Manual = short_answer, or an objective question without an answer key
  // (same rule as 542 lms_auto_grade_quiz_attempt). A manual question counts as
  // graded only when its answer row has graded_at and points_awarded set.
  const pending = await findPendingManualQuestions(
    supabase,
    attemptId,
    [...pointsByQuestion.keys()],
    typeByQuestion,
    (viewRows ?? []) as DbAnswerViewRow[]
  );
  if (pending.error) return { status: "error", error: pending.error };
  const pendingQuestionIds = pending.ids;

  const finalize = body.finalize !== false;
  if (finalize && pendingQuestionIds.length > 0) {
    // Grades submitted in this request are already saved. Keep the attempt
    // un-finalized (status stays 'submitted', or 'graded' if it already was)
    // and tell the grader exactly what is left.
    // PR #921 N3: keep <= 160 chars so the Wave B client shows it verbatim
    // (formatFriendlyWaveBError replaces longer 409 messages). No raw UUIDs;
    // the pending IDs go in structured fields instead.
    const n = pendingQuestionIds.length;
    return {
      status: "conflict",
      message: `Cannot finalize: ${n} manual question${n === 1 ? "" : "s"} still need${n === 1 ? "s" : ""} grading. Grades sent were saved. Grade the rest, or save without finalizing.`,
      pendingManualCount: n,
      pendingQuestionIds,
    };
  }
  const nextStatus: QuizAttemptStatus = finalize ? "graded" : attempt.status;

  const { data: updatedAttempt, error: finalErr } = await supabase
    .from("lms_quiz_attempts")
    .update({
      status: nextStatus,
      score_points: scorePoints,
      max_points: maxPoints,
      percentage,
      passed,
      graded_by: graderUserId,
      graded_at: new Date().toISOString(),
    })
    .eq("id", attemptId)
    .eq("quiz_id", quizId)
    .select(ATTEMPT_COLUMNS)
    .single();
  if (finalErr) return { status: "error", error: extractPgError(finalErr) };

  const finalAttempt = mapAttempt(updatedAttempt as DbAttemptRow);
  return {
    status: "ok",
    data: {
      attempt: finalAttempt,
      answers,
      pendingManualCount: pendingQuestionIds.length,
      pendingQuestionIds,
      finalized: finalAttempt.status === "graded",
    },
  };
}

async function findPendingManualQuestions(
  supabase: Client,
  attemptId: string,
  questionIds: string[],
  typeByQuestion: Map<string, QuizQuestionType>,
  viewRows: DbAnswerViewRow[]
): Promise<{ ids: string[]; error: null } | { ids: string[]; error: WaveBError }> {
  void attemptId;
  if (questionIds.length === 0) return { ids: [], error: null };
  const { data: keyRows, error: keyErr } = await supabase
    .from("lms_quiz_question_keys")
    .select("question_id, correct_answer_json")
    .in("question_id", questionIds);
  if (keyErr) return { ids: [], error: extractPgError(keyErr) };
  const keyed = new Set(
    ((keyRows ?? []) as Array<{ question_id: string; correct_answer_json: unknown }>)
      .filter((k) => k.correct_answer_json !== null && k.correct_answer_json !== undefined)
      .map((k) => k.question_id)
  );

  const byQuestion = new Map<string, DbAnswerViewRow>();
  for (const row of viewRows) byQuestion.set(row.question_id, row);

  const ids: string[] = [];
  for (const qid of questionIds) {
    const type = typeByQuestion.get(qid);
    const objective =
      type === "multiple_choice" || type === "multi_select" || type === "true_false";
    const manual = !objective || !keyed.has(qid);
    if (!manual) continue;
    const row = byQuestion.get(qid);
    const graded =
      Boolean(row) &&
      row!.graded_at !== null &&
      row!.graded_at !== undefined &&
      row!.points_awarded !== null &&
      row!.points_awarded !== undefined;
    if (!graded) ids.push(qid);
  }
  return { ids, error: null };
}

export const QUIZ_TIME_LIMIT_EXCEEDED_MESSAGE =
  "The quiz time limit has expired, so this attempt could not be submitted. Your saved answers are kept. Ask your instructor to close or reset this attempt.";

/** 542 lms_quiz_attempts_guard raises 'quiz time limit exceeded' (ERRCODE 23514). */
export function isQuizTimeLimitError(error: WaveBError | null | undefined): boolean {
  if (!error) return false;
  return /quiz time limit exceeded/i.test(error.message ?? "");
}

export type CloseExpiredAttemptAction = "reset" | "submit";

/**
 * Instructor/staff closes an expired in_progress timed attempt (PR #906 S3,
 * PR #908 nit 2). 542's attempts guard refuses any grader UPDATE of an
 * unsubmitted attempt ("cannot grade an unsubmitted attempt"), so the write
 * runs on the service-role client AFTER the route has verified canGrade.
 *
 * - action "reset" (default): deletes the expired attempt (answers cascade),
 *   so it no longer blocks a new attempt and no longer counts toward
 *   max_attempts. The student can start again.
 * - action "submit": marks the attempt submitted with the answers saved so
 *   far (submitted_at = now) so staff can grade it. It still counts toward
 *   max_attempts.
 */
export async function closeExpiredQuizAttempt(
  supabase: Client,
  adminClient: Client,
  params: {
    quizId: string;
    attemptId: string;
    actorUserId: string;
    isAdmin: boolean;
    action: CloseExpiredAttemptAction;
  }
): Promise<
  WaveBResult<
    | { action: "reset"; quizId: string; attemptId: string; studentUserId: string; deleted: true }
    | {
        action: "submit";
        quizId: string;
        attempt: QuizAttemptDto;
        autoGrade: AutoGradeSummaryDto | null;
        autoGradeError: string | null;
      }
  >
> {
  const { quizId, attemptId } = params;
  const [quizRes, attemptRes] = await Promise.all([
    supabase.from("lms_quizzes").select("id, time_limit_minutes").eq("id", quizId).maybeSingle(),
    supabase
      .from("lms_quiz_attempts")
      .select(ATTEMPT_COLUMNS)
      .eq("id", attemptId)
      .eq("quiz_id", quizId)
      .maybeSingle(),
  ]);
  if (quizRes.error) return { status: "error", error: extractPgError(quizRes.error) };
  if (attemptRes.error) return { status: "error", error: extractPgError(attemptRes.error) };
  if (!quizRes.data) return { status: "not_found", message: "Quiz not found" };
  if (!attemptRes.data) return { status: "not_found", message: "Attempt not found" };

  const quiz = quizRes.data as { id: string; time_limit_minutes: number | null };
  const attempt = attemptRes.data as DbAttemptRow;

  if (!params.isAdmin && attempt.student_user_id === params.actorUserId) {
    return { status: "forbidden", message: "Staff cannot close or reset their own quiz attempt" };
  }
  if (attempt.status !== "in_progress" || attempt.submitted_at !== null) {
    return {
      status: "conflict",
      message: "Only an in-progress attempt can be closed or reset; this attempt is already submitted",
    };
  }
  if (quiz.time_limit_minutes === null || quiz.time_limit_minutes === undefined) {
    return {
      status: "conflict",
      message: "This quiz has no time limit, so the attempt cannot be expired",
    };
  }
  const deadline = Date.parse(attempt.started_at) + quiz.time_limit_minutes * 60_000;
  if (!Number.isFinite(deadline) || Date.now() <= deadline) {
    return {
      status: "conflict",
      message: "This attempt is still within its time limit and cannot be closed or reset yet",
    };
  }

  if (params.action === "reset") {
    const { data: deleted, error: delErr } = await adminClient
      .from("lms_quiz_attempts")
      .delete()
      .eq("id", attemptId)
      .eq("quiz_id", quizId)
      .eq("status", "in_progress")
      .is("submitted_at", null)
      .select("id");
    if (delErr) return { status: "error", error: extractPgError(delErr) };
    if (!Array.isArray(deleted) || deleted.length === 0) {
      return { status: "conflict", message: "Attempt changed before it could be reset. Reload and try again." };
    }
    await recordAttemptCloseAudit(adminClient, {
      actorUserId: params.actorUserId,
      quizId,
      attemptId,
      studentUserId: attempt.student_user_id,
      attemptNo: attempt.attempt_no,
      startedAt: attempt.started_at,
      action: "reset",
    });
    return {
      status: "ok",
      data: {
        action: "reset",
        quizId,
        attemptId,
        studentUserId: attempt.student_user_id,
        deleted: true,
      },
    };
  }

  const { data: closed, error: closeErr } = await adminClient
    .from("lms_quiz_attempts")
    .update({ status: "submitted", submitted_at: new Date().toISOString() })
    .eq("id", attemptId)
    .eq("quiz_id", quizId)
    .eq("status", "in_progress")
    .is("submitted_at", null)
    .select(ATTEMPT_COLUMNS);
  if (closeErr) return { status: "error", error: extractPgError(closeErr) };
  if (!Array.isArray(closed) || closed.length === 0) {
    return { status: "conflict", message: "Attempt changed before it could be closed. Reload and try again." };
  }
  await recordAttemptCloseAudit(adminClient, {
    actorUserId: params.actorUserId,
    quizId,
    attemptId,
    studentUserId: attempt.student_user_id,
    attemptNo: attempt.attempt_no,
    startedAt: attempt.started_at,
    action: "submit",
  });

  // Auto-grade objective questions as the staff caller (542 allows graders).
  let autoGrade: AutoGradeSummaryDto | null = null;
  let autoGradeError: string | null = null;
  const { data: agRaw, error: agErr } = await supabase.rpc("lms_auto_grade_quiz_attempt", {
    p_attempt_id: attemptId,
  });
  if (agErr) {
    const pgErr = extractPgError(agErr);
    console.error("[lms-wave-b] auto-grade after closing expired attempt:", pgErr.code ?? "", pgErr.message);
    autoGradeError = "Attempt was closed, but automatic grading did not run. Grade it manually.";
  } else {
    const ag = (agRaw ?? {}) as Record<string, unknown>;
    autoGrade = {
      attemptId: String(ag.attempt_id ?? attemptId),
      status: (ag.status as QuizAttemptStatus) ?? "submitted",
      scorePoints: Number(ag.score_points ?? 0),
      maxPoints: Number(ag.max_points ?? 0),
      percentage: Number(ag.percentage ?? 0),
      passed: typeof ag.passed === "boolean" ? ag.passed : null,
      autoGradedCount: Number(ag.auto_graded_count ?? 0),
      pendingManualCount: Number(ag.pending_manual_count ?? 0),
    };
  }

  const { data: reloaded, error: reloadErr } = await supabase
    .from("lms_quiz_attempts")
    .select(ATTEMPT_COLUMNS)
    .eq("id", attemptId)
    .eq("quiz_id", quizId)
    .maybeSingle();
  if (reloadErr) return { status: "error", error: extractPgError(reloadErr) };

  return {
    status: "ok",
    data: {
      action: "submit",
      quizId,
      attempt: mapAttempt((reloaded ?? closed[0]) as DbAttemptRow),
      autoGrade,
      autoGradeError,
    },
  };
}

/**
 * PR #921 N2: audit trail for service-role close/reset of expired attempts.
 * Writes to the existing public.audit_logs table (001; service role bypasses
 * its RLS) and emits a structured console.info JSON line. Best-effort: a
 * failed audit write is logged and never fails the close/reset itself,
 * matching the repo convention of logging audit insert errors.
 */
async function recordAttemptCloseAudit(
  adminClient: Client,
  entry: {
    actorUserId: string;
    quizId: string;
    attemptId: string;
    studentUserId: string;
    attemptNo: number;
    startedAt: string;
    action: CloseExpiredAttemptAction;
  }
): Promise<void> {
  const at = new Date().toISOString();
  const changes = {
    action: entry.action,
    quizId: entry.quizId,
    attemptId: entry.attemptId,
    studentUserId: entry.studentUserId,
    attemptNo: entry.attemptNo,
    startedAt: entry.startedAt,
    staffUserId: entry.actorUserId,
    via: "service_role",
    at,
  };
  console.info(
    JSON.stringify({
      audit: "lms_quiz_attempt_" + (entry.action === "reset" ? "reset" : "closed"),
      ...changes,
    })
  );
  try {
    const { error } = await adminClient.from("audit_logs").insert({
      user_id: entry.actorUserId,
      action: entry.action === "reset" ? "lms_quiz_attempt_reset" : "lms_quiz_attempt_closed",
      resource_type: "lms_quiz_attempts",
      resource_id: entry.attemptId,
      changes,
      created_at: at,
    });
    if (error) {
      const pgErr = extractPgError(error);
      console.error("[lms-wave-b] audit_logs insert failed for attempt close:", pgErr.code ?? "", pgErr.message);
    }
  } catch (e) {
    console.error("[lms-wave-b] audit_logs insert threw for attempt close:", e instanceof Error ? e.message : String(e));
  }
}
