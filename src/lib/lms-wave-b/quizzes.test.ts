import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  LMS_QUIZ_ANSWERS_SAFE_COLUMNS,
  LMS_QUIZ_ANSWERS_VIEW_COLUMNS,
  getQuizAttemptDetail,
  getQuizWithQuestions,
  gradeQuizAttempt,
  saveQuizAttemptAnswers,
  submitQuizAttempt,
} from "./quizzes";

const QUIZ_ID = "11111111-1111-4111-8111-111111111111";
const COURSE_ID = "22222222-2222-4222-8222-222222222222";
const Q1_ID = "33333333-3333-4333-8333-333333333331";
const Q2_ID = "33333333-3333-4333-8333-333333333332";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";
const ENROLL_ID = "55555555-5555-4555-8555-555555555555";
const STUDENT_ID = "66666666-6666-4666-8666-666666666666";
const GRADER_ID = "77777777-7777-4777-8777-777777777777";

describe("lms-wave-b quizzes — N1 compliance & grading", () => {
  it("N1 static guard: never uses .select() or .select('*') on lms_quiz_answers", () => {
    const raw = readFileSync(resolve(process.cwd(), "src/lib/lms-wave-b/quizzes.ts"), "utf8");
    const codeOnly = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    // Ensure no direct .from("lms_quiz_answers").select(...) reads
    expect(codeOnly).not.toMatch(/from\(["']lms_quiz_answers["']\)\s*\.select\(/);
    // Ensure no bare .select() or .select("*") anywhere in quizzes.ts
    expect(codeOnly).not.toMatch(/\.select\(\s*\)/);
    expect(codeOnly).not.toMatch(/\.select\(\s*["']\*["']\s*\)/);
  });

  it("never queries lms_quiz_question_keys or exposes answerKey for students", async () => {
    const tablesQueried: string[] = [];
    const supabase = {
      from: vi.fn((table: string) => {
        tablesQueried.push(table);
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: () => chain,
          order: () => chain,
          maybeSingle: async () => {
            if (table === "lms_quizzes") {
              return {
                data: {
                  id: QUIZ_ID,
                  course_id: COURSE_ID,
                  module_id: null,
                  lesson_id: null,
                  title: "Quiz 1",
                  instructions: null,
                  status: "published",
                  time_limit_minutes: 30,
                  max_attempts: 2,
                  passing_score_pct: 70,
                  shuffle_questions: false,
                  show_answers_after_submit: false,
                  due_at: null,
                  created_by: GRADER_ID,
                  created_at: "2026-01-01T00:00:00Z",
                  updated_at: "2026-01-01T00:00:00Z",
                },
                error: null,
              };
            }
            return { data: null, error: null };
          },
          then: (resolveFn: (v: unknown) => void) => {
            if (table === "lms_quiz_questions") {
              resolveFn({
                data: [
                  {
                    id: Q1_ID,
                    quiz_id: QUIZ_ID,
                    question_type: "multiple_choice",
                    prompt: "2 + 2?",
                    options_json: ["3", "4"],
                    points: 5,
                    sort_order: 0,
                    created_by: GRADER_ID,
                    created_at: "2026-01-01T00:00:00Z",
                    updated_at: "2026-01-01T00:00:00Z",
                  },
                ],
                error: null,
              });
            }
          },
        };
        return chain;
      }),
    };

    const res = await getQuizWithQuestions(supabase, QUIZ_ID, { includeAnswerKeys: false });
    expect(res.status).toBe("ok");
    expect(tablesQueried).not.toContain("lms_quiz_question_keys");
    if (res.status === "ok") {
      expect(res.data.questions[0].answerKey).toBeUndefined();
      expect("answerKey" in res.data.questions[0]).toBe(false);
    }
  });

  it("N1 runtime guard: saveQuizAttemptAnswers uses LMS_QUIZ_ANSWERS_SAFE_COLUMNS on upsert", async () => {
    const answerSelectCols: string[] = [];
    const supabase = {
      from: vi.fn((table: string) => {
        const chain = {
          select: (cols?: string) => {
            if (table === "lms_quiz_answers") answerSelectCols.push(cols ?? "<BARE>");
            return chain;
          },
          upsert: () => chain,
          eq: () => chain,
          maybeSingle: async () => {
            if (table === "lms_quiz_attempts") {
              return {
                data: {
                  id: ATTEMPT_ID,
                  quiz_id: QUIZ_ID,
                  student_user_id: STUDENT_ID,
                  status: "in_progress",
                  submitted_at: null,
                },
                error: null,
              };
            }
            return { data: null, error: null };
          },
          then: (resolveFn: (v: unknown) => void) => {
            if (table === "lms_quiz_questions") {
              resolveFn({ data: [{ id: Q1_ID }], error: null });
            } else if (table === "lms_quiz_answers") {
              resolveFn({
                data: [
                  {
                    id: "ans-1",
                    attempt_id: ATTEMPT_ID,
                    question_id: Q1_ID,
                    answer_json: "4",
                    created_at: "2026-01-01T00:00:00Z",
                    updated_at: "2026-01-01T00:00:00Z",
                  },
                ],
                error: null,
              });
            }
          },
        };
        return chain;
      }),
    };

    const res = await saveQuizAttemptAnswers(supabase, {
      quizId: QUIZ_ID,
      attemptId: ATTEMPT_ID,
      studentUserId: STUDENT_ID,
      rawAnswers: [{ questionId: Q1_ID, answerJson: "4" }],
    });

    expect(res.status).toBe("ok");
    expect(answerSelectCols).toEqual([LMS_QUIZ_ANSWERS_SAFE_COLUMNS]);
  });

  it("N1 runtime guard: getQuizAttemptDetail and submitQuizAttempt read answers ONLY from lms_quiz_answers_view", async () => {
    const readTables: Array<{ table: string; cols: string | undefined }> = [];
    const baseAttempt = {
      id: ATTEMPT_ID,
      quiz_id: QUIZ_ID,
      enrollment_id: ENROLL_ID,
      student_user_id: STUDENT_ID,
      attempt_no: 1,
      status: "in_progress",
      started_at: "2026-01-01T00:00:00Z",
      submitted_at: null,
      score_points: null,
      max_points: null,
      percentage: null,
      passed: null,
      graded_by: null,
      graded_at: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };

    const supabase = {
      rpc: vi.fn(async (name: string) => {
        if (name === "lms_auto_grade_quiz_attempt") {
          return {
            data: {
              attempt_id: ATTEMPT_ID,
              status: "graded",
              score_points: 5,
              max_points: 5,
              percentage: 100,
              passed: true,
              auto_graded_count: 1,
              pending_manual_count: 0,
            },
            error: null,
          };
        }
        return { data: null, error: null };
      }),
      from: vi.fn((table: string) => {
        let lastCols: string | undefined;
        const chain = {
          select: (cols?: string) => {
            lastCols = cols;
            readTables.push({ table, cols });
            return chain;
          },
          update: () => chain,
          eq: () => chain,
          order: () => chain,
          maybeSingle: async () => ({ data: baseAttempt, error: null }),
          single: async () => ({
            data: { ...baseAttempt, status: "graded", submitted_at: "2026-01-01T00:10:00Z", score_points: 5, max_points: 5, percentage: 100, passed: true },
            error: null,
          }),
          then: (resolveFn: (v: unknown) => void) => {
            if (table === "lms_quiz_answers_view") {
              expect(lastCols).toBe(LMS_QUIZ_ANSWERS_VIEW_COLUMNS);
              resolveFn({
                data: [
                  {
                    id: "ans-1",
                    attempt_id: ATTEMPT_ID,
                    question_id: Q1_ID,
                    answer_json: "4",
                    is_correct: null,
                    points_awarded: null,
                    feedback: null,
                    graded_by: null,
                    graded_at: null,
                    created_at: "2026-01-01T00:00:00Z",
                    updated_at: "2026-01-01T00:00:00Z",
                  },
                ],
                error: null,
              });
            }
          },
        };
        return chain;
      }),
    };

    const subRes = await submitQuizAttempt(supabase, {
      quizId: QUIZ_ID,
      attemptId: ATTEMPT_ID,
      studentUserId: STUDENT_ID,
    });
    expect(subRes.status).toBe("ok");
    expect(readTables.some((r) => r.table === "lms_quiz_answers")).toBe(false);
    expect(readTables.some((r) => r.table === "lms_quiz_answers_view")).toBe(true);

    const detailRes = await getQuizAttemptDetail(supabase, QUIZ_ID, ATTEMPT_ID, {
      isStaff: false,
      studentUserId: STUDENT_ID,
    });
    expect(detailRes.status).toBe("ok");
    if (detailRes.status === "ok") {
      expect(detailRes.data.answers[0].isCorrect).toBeNull();
    }
  });

  it("forbids non-admin self-grading and uses safe columns on manual grade update", async () => {
    const answerUpdateSelectCols: string[] = [];
    const submittedAttempt = {
      id: ATTEMPT_ID,
      quiz_id: QUIZ_ID,
      enrollment_id: ENROLL_ID,
      student_user_id: STUDENT_ID,
      attempt_no: 1,
      status: "submitted",
      started_at: "2026-01-01T00:00:00Z",
      submitted_at: "2026-01-01T00:10:00Z",
      score_points: 5,
      max_points: 10,
      percentage: 50,
      passed: false,
      graded_by: null,
      graded_at: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:10:00Z",
    };

    const supabase = {
      from: vi.fn((table: string) => {
        const chain = {
          select: (cols?: string) => {
            if (table === "lms_quiz_answers") answerUpdateSelectCols.push(cols ?? "<BARE>");
            return chain;
          },
          update: () => chain,
          eq: () => chain,
          in: () => chain,
          order: () => chain,
          maybeSingle: async () => {
            if (table === "lms_quizzes") {
              return { data: { id: QUIZ_ID, passing_score_pct: 70 }, error: null };
            }
            if (table === "lms_quiz_attempts") {
              return { data: submittedAttempt, error: null };
            }
            return { data: null, error: null };
          },
          single: async () => ({
            data: {
              ...submittedAttempt,
              status: "graded",
              score_points: 9,
              max_points: 10,
              percentage: 90,
              passed: true,
              graded_by: GRADER_ID,
              graded_at: "2026-01-01T01:00:00Z",
            },
            error: null,
          }),
          then: (resolveFn: (v: unknown) => void) => {
            if (table === "lms_quiz_questions") {
              resolveFn({
                data: [
                  { id: Q1_ID, points: 5 },
                  { id: Q2_ID, points: 5 },
                ],
                error: null,
              });
            } else if (table === "lms_quiz_answers") {
              resolveFn({ data: [{ id: "ans-2" }], error: null });
            } else if (table === "lms_quiz_question_keys") {
              resolveFn({ data: [], error: null });
            } else if (table === "lms_quiz_answers_view") {
              resolveFn({
                data: [
                  { id: "ans-1", attempt_id: ATTEMPT_ID, question_id: Q1_ID, answer_json: "4", is_correct: true, points_awarded: 5, feedback: null, graded_by: null, graded_at: "2026-01-01T00:10:00Z", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:10:00Z" },
                  { id: "ans-2", attempt_id: ATTEMPT_ID, question_id: Q2_ID, answer_json: "Essay text", is_correct: true, points_awarded: 4, feedback: "Good work", graded_by: GRADER_ID, graded_at: "2026-01-01T01:00:00Z", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T01:00:00Z" },
                ],
                error: null,
              });
            }
          },
        };
        return chain;
      }),
    };

    // Self-grade blocked for non-admin
    const selfRes = await gradeQuizAttempt(supabase, {
      quizId: QUIZ_ID,
      attemptId: ATTEMPT_ID,
      graderUserId: STUDENT_ID,
      isAdmin: false,
      body: { grades: [{ questionId: Q2_ID, pointsAwarded: 5 }] },
    });
    expect(selfRes.status).toBe("forbidden");

    // Valid staff grade succeeds and uses safe columns
    const okRes = await gradeQuizAttempt(supabase, {
      quizId: QUIZ_ID,
      attemptId: ATTEMPT_ID,
      graderUserId: GRADER_ID,
      isAdmin: false,
      body: { grades: [{ questionId: Q2_ID, pointsAwarded: 4, feedback: "Good work" }] },
    });
    expect(okRes.status).toBe("ok");
    expect(answerUpdateSelectCols).toEqual([LMS_QUIZ_ANSWERS_SAFE_COLUMNS]);
    if (okRes.status === "ok") {
      expect(okRes.data.attempt.status).toBe("graded");
      expect(okRes.data.attempt.percentage).toBe(90);
      expect(okRes.data.attempt.passed).toBe(true);
    }
  });
});
