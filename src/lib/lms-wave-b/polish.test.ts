import { describe, expect, it, vi } from "vitest";
import {
  LMS_QUIZ_ANSWERS_SAFE_COLUMNS,
  closeExpiredQuizAttempt,
  gradeQuizAttempt,
  startQuizAttempt,
  submitQuizAttempt,
} from "./quizzes";

const QUIZ_ID = "11111111-1111-4111-8111-111111111111";
const COURSE_ID = "22222222-2222-4222-8222-222222222222";
const Q1_ID = "33333333-3333-4333-8333-333333333331"; // multiple choice
const Q2_ID = "33333333-3333-4333-8333-333333333332"; // short answer
const Q3_ID = "33333333-3333-4333-8333-333333333333"; // short answer
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";
const ENROLL_ID = "55555555-5555-4555-8555-555555555555";
const STUDENT_ID = "66666666-6666-4666-8666-666666666666";
const GRADER_ID = "77777777-7777-4777-8777-777777777777";

type Result = { data: unknown; error: unknown };
type Call = {
  table: string;
  op: "select" | "insert" | "update" | "upsert" | "delete";
  payload?: unknown;
  selectCols?: string;
  filters: Array<[string, string, unknown]>;
  client: "session" | "admin";
};
type Handler = (call: Call, mode: "many" | "single" | "maybe") => Result;

/** Minimal chainable Supabase mock; every terminal call is dispatched to handler. */
function makeClient(handler: Handler, client: "session" | "admin", calls: Call[], rpc?: (name: string) => Result) {
  return {
    rpc: vi.fn(async (name: string) => (rpc ? rpc(name) : { data: null, error: null })),
    from: vi.fn((table: string) => {
      const call: Call = { table, op: "select", filters: [], client };
      calls.push(call);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const chain: any = {
        select: (cols?: string) => {
          call.selectCols = cols;
          return chain;
        },
        insert: (payload: unknown) => {
          call.op = "insert";
          call.payload = payload;
          return chain;
        },
        update: (payload: unknown) => {
          call.op = "update";
          call.payload = payload;
          return chain;
        },
        upsert: (payload: unknown) => {
          call.op = "upsert";
          call.payload = payload;
          return chain;
        },
        delete: () => {
          call.op = "delete";
          return chain;
        },
        eq: (c: string, v: unknown) => {
          call.filters.push(["eq", c, v]);
          return chain;
        },
        is: (c: string, v: unknown) => {
          call.filters.push(["is", c, v]);
          return chain;
        },
        in: (c: string, v: unknown) => {
          call.filters.push(["in", c, v]);
          return chain;
        },
        order: () => chain,
        limit: () => chain,
        range: () => chain,
        maybeSingle: async () => handler(call, "maybe"),
        single: async () => handler(call, "single"),
        then: (res: (v: Result) => unknown, rej?: (e: unknown) => unknown) =>
          Promise.resolve()
            .then(() => handler(call, "many"))
            .then(res, rej),
      };
      return chain;
    }),
  };
}

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

function attemptRow(overrides: Record<string, unknown> = {}) {
  return {
    id: ATTEMPT_ID,
    quiz_id: QUIZ_ID,
    enrollment_id: ENROLL_ID,
    student_user_id: STUDENT_ID,
    attempt_no: 1,
    status: "in_progress",
    started_at: minutesAgo(45),
    submitted_at: null,
    score_points: null,
    max_points: null,
    percentage: null,
    passed: null,
    graded_by: null,
    graded_at: null,
    created_at: minutesAgo(45),
    updated_at: minutesAgo(45),
    ...overrides,
  };
}

// ── Expired attempt close / reset ─────────────────────────────────────

describe("closeExpiredQuizAttempt (PR #906 S3 / PR #908 nit 2)", () => {
  function setup(opts: {
    attempt?: Record<string, unknown> | null;
    timeLimit?: number | null;
    adminRows?: unknown[];
    remainingAttempts?: unknown[];
  }) {
    const calls: Call[] = [];
    const session = makeClient(
      (call) => {
        if (call.table === "lms_quizzes") {
          return {
            data: {
              id: QUIZ_ID,
              course_id: COURSE_ID,
              status: "published",
              time_limit_minutes: opts.timeLimit === undefined ? 30 : opts.timeLimit,
              max_attempts: 1,
              due_at: null,
            },
            error: null,
          };
        }
        if (call.table === "lms_quiz_attempts") {
          if (call.op === "select" && call.filters.some(([k, c]) => k === "eq" && c === "enrollment_id")) {
            return { data: opts.remainingAttempts ?? [], error: null };
          }
          if (call.op === "insert") return { data: attemptRow({ attempt_no: 2, started_at: new Date().toISOString() }), error: null };
          return { data: opts.attempt === undefined ? attemptRow() : opts.attempt, error: null };
        }
        return { data: null, error: null };
      },
      "session",
      calls,
      () => ({
        data: {
          attempt_id: ATTEMPT_ID,
          status: "submitted",
          score_points: 5,
          max_points: 10,
          percentage: 50,
          passed: false,
          auto_graded_count: 1,
          pending_manual_count: 1,
        },
        error: null,
      })
    );
    const admin = makeClient(
      () => ({ data: opts.adminRows ?? [{ id: ATTEMPT_ID }], error: null }),
      "admin",
      calls
    );
    return { calls, session, admin };
  }

  const base = { quizId: QUIZ_ID, attemptId: ATTEMPT_ID, actorUserId: GRADER_ID, isAdmin: false };

  it("reset deletes the expired in_progress attempt via service role, guarded by status", async () => {
    const { calls, session, admin } = setup({});
    const res = await closeExpiredQuizAttempt(session, admin, { ...base, action: "reset" });
    expect(res.status).toBe("ok");
    if (res.status === "ok") {
      expect(res.data).toEqual({
        action: "reset",
        quizId: QUIZ_ID,
        attemptId: ATTEMPT_ID,
        studentUserId: STUDENT_ID,
        deleted: true,
      });
    }
    const del = calls.find((c) => c.op === "delete");
    expect(del?.client).toBe("admin");
    expect(del?.table).toBe("lms_quiz_attempts");
    expect(del?.filters).toContainEqual(["eq", "status", "in_progress"]);
    expect(del?.filters).toContainEqual(["is", "submitted_at", null]);
    // Reads used the staff session client; the service role only deletes and writes the audit row.
    expect(calls.filter((c) => c.client === "admin").map((c) => [c.table, c.op])).toEqual([
      ["lms_quiz_attempts", "delete"],
      ["audit_logs", "insert"],
    ]);
  });

  it("after a reset the student is no longer blocked from starting a new attempt", async () => {
    const { session } = setup({ remainingAttempts: [] });
    const res = await startQuizAttempt(session, {
      quizId: QUIZ_ID,
      enrollmentId: ENROLL_ID,
      studentUserId: STUDENT_ID,
    });
    expect(res.status).toBe("ok");

    const blocked = setup({ remainingAttempts: [{ id: ATTEMPT_ID, attempt_no: 1, status: "in_progress" }] });
    const res2 = await startQuizAttempt(blocked.session, {
      quizId: QUIZ_ID,
      enrollmentId: ENROLL_ID,
      studentUserId: STUDENT_ID,
    });
    expect(res2.status).toBe("conflict");
  });

  it("submit closes the expired attempt as submitted and auto-grades saved answers", async () => {
    const { calls, session, admin } = setup({
      attempt: attemptRow({ status: "submitted", submitted_at: new Date().toISOString() }),
    });
    // First read must show in_progress; reload after close shows submitted.
    let reads = 0;
    const sessionWithReads = {
      ...session,
      from: vi.fn((table: string) => {
        const inner = session.from(table);
        if (table === "lms_quiz_attempts") {
          const orig = inner.maybeSingle;
          inner.maybeSingle = async () => {
            reads += 1;
            if (reads === 1) return { data: attemptRow(), error: null };
            return orig();
          };
        }
        return inner;
      }),
    };
    const res = await closeExpiredQuizAttempt(sessionWithReads, admin, { ...base, action: "submit" });
    expect(res.status).toBe("ok");
    if (res.status === "ok" && res.data.action === "submit") {
      expect(res.data.attempt.status).toBe("submitted");
      expect(res.data.autoGrade?.pendingManualCount).toBe(1);
      expect(res.data.autoGradeError).toBeNull();
    }
    const upd = calls.find((c) => c.op === "update");
    expect(upd?.client).toBe("admin");
    expect((upd?.payload as { status: string }).status).toBe("submitted");
    expect(upd?.filters).toContainEqual(["eq", "status", "in_progress"]);
    expect(session.rpc).toHaveBeenCalledWith("lms_auto_grade_quiz_attempt", { p_attempt_id: ATTEMPT_ID });
  });

  it("rejects an attempt that is still within its time limit", async () => {
    const { calls, session, admin } = setup({ attempt: attemptRow({ started_at: minutesAgo(5) }) });
    const res = await closeExpiredQuizAttempt(session, admin, { ...base, action: "reset" });
    expect(res.status).toBe("conflict");
    expect(calls.some((c) => c.client === "admin")).toBe(false);
  });

  it("rejects submitted or graded attempts", async () => {
    for (const status of ["submitted", "graded"]) {
      const { calls, session, admin } = setup({
        attempt: attemptRow({ status, submitted_at: minutesAgo(10) }),
      });
      const res = await closeExpiredQuizAttempt(session, admin, { ...base, action: "reset" });
      expect(res.status).toBe("conflict");
      expect(calls.some((c) => c.client === "admin")).toBe(false);
    }
  });

  it("rejects quizzes without a time limit", async () => {
    const { session, admin } = setup({ timeLimit: null });
    const res = await closeExpiredQuizAttempt(session, admin, { ...base, action: "reset" });
    expect(res.status).toBe("conflict");
  });

  it("forbids non-admin staff from closing their own attempt", async () => {
    const { session, admin } = setup({});
    const res = await closeExpiredQuizAttempt(session, admin, {
      ...base,
      actorUserId: STUDENT_ID,
      action: "reset",
    });
    expect(res.status).toBe("forbidden");
  });

  it("returns 404 when the attempt does not exist on this quiz", async () => {
    const { session, admin } = setup({ attempt: null });
    const res = await closeExpiredQuizAttempt(session, admin, { ...base, action: "reset" });
    expect(res.status).toBe("not_found");
  });

  it("returns conflict when the attempt changed before the reset write", async () => {
    const { session, admin } = setup({ adminRows: [] });
    const res = await closeExpiredQuizAttempt(session, admin, { ...base, action: "reset" });
    expect(res.status).toBe("conflict");
  });
});

// ── Time-limit error mapping on student submit ───────────────────────

describe("submitQuizAttempt time-limit mapping", () => {
  it("maps 542's 'quiz time limit exceeded' to a clear time_limit_exceeded result", async () => {
    const calls: Call[] = [];
    const session = makeClient((call) => {
      if (call.table === "lms_quiz_attempts" && call.op === "update") {
        return { data: null, error: { code: "23514", message: "quiz time limit exceeded" } };
      }
      if (call.table === "lms_quiz_attempts") return { data: attemptRow(), error: null };
      return { data: null, error: null };
    }, "session", calls);
    const res = await submitQuizAttempt(session, {
      quizId: QUIZ_ID,
      attemptId: ATTEMPT_ID,
      studentUserId: STUDENT_ID,
    });
    expect(res.status).toBe("time_limit_exceeded");
    if (res.status === "time_limit_exceeded") {
      expect(res.message).toMatch(/time limit has expired/i);
      expect(res.message).toMatch(/instructor/i);
    }
  });

  it("leaves other submit errors as generic database errors", async () => {
    const calls: Call[] = [];
    const session = makeClient((call) => {
      if (call.table === "lms_quiz_attempts" && call.op === "update") {
        return { data: null, error: { code: "23514", message: "some other check" } };
      }
      if (call.table === "lms_quiz_attempts") return { data: attemptRow(), error: null };
      return { data: null, error: null };
    }, "session", calls);
    const res = await submitQuizAttempt(session, {
      quizId: QUIZ_ID,
      attemptId: ATTEMPT_ID,
      studentUserId: STUDENT_ID,
    });
    expect(res.status).toBe("error");
  });
});

// ── Manual grading edge cases ────────────────────────────────────────

describe("gradeQuizAttempt manual grading edge cases (PR #906 S1/S2)", () => {
  type AnswerState = Record<string, { graded_at: string | null; points_awarded: number | null; answer_json: unknown }>;

  function setup(opts: {
    existing: AnswerState;
    updatedRows?: Record<string, unknown[]>;
    keys?: string[];
    finalizeStatus?: string;
  }) {
    const calls: Call[] = [];
    const state: AnswerState = { ...opts.existing };
    const submitted = attemptRow({ status: "submitted", submitted_at: minutesAgo(5) });
    const session = makeClient((call, mode) => {
      if (call.table === "lms_quizzes") {
        return { data: { id: QUIZ_ID, passing_score_pct: 50 }, error: null };
      }
      if (call.table === "lms_quiz_attempts") {
        if (mode === "single") {
          const patch = call.payload as { status: string };
          return { data: { ...submitted, status: patch.status, graded_at: minutesAgo(0) }, error: null };
        }
        return { data: submitted, error: null };
      }
      if (call.table === "lms_quiz_questions") {
        return {
          data: [
            { id: Q1_ID, points: 5, question_type: "multiple_choice" },
            { id: Q2_ID, points: 5, question_type: "short_answer" },
            { id: Q3_ID, points: 5, question_type: "short_answer" },
          ],
          error: null,
        };
      }
      if (call.table === "lms_quiz_question_keys") {
        return { data: (opts.keys ?? [Q1_ID]).map((id) => ({ question_id: id, correct_answer_json: "4" })), error: null };
      }
      if (call.table === "lms_quiz_answers" && call.op === "update") {
        const qid = call.filters.find(([, c]) => c === "question_id")?.[2] as string;
        if (opts.updatedRows && qid in opts.updatedRows) return { data: opts.updatedRows[qid], error: null };
        if (!(qid in state)) return { data: [], error: null };
        const p = call.payload as { graded_at: string; points_awarded: number };
        state[qid] = { ...state[qid], graded_at: p.graded_at, points_awarded: p.points_awarded };
        return { data: [{ id: "ans-" + qid }], error: null };
      }
      if (call.table === "lms_quiz_answers_view") {
        return {
          data: Object.entries(state).map(([qid, a]) => ({
            id: "ans-" + qid,
            attempt_id: ATTEMPT_ID,
            question_id: qid,
            answer_json: a.answer_json,
            is_correct: null,
            points_awarded: a.points_awarded,
            feedback: null,
            graded_by: null,
            graded_at: a.graded_at,
            created_at: minutesAgo(20),
            updated_at: minutesAgo(20),
          })),
          error: null,
        };
      }
      return { data: null, error: null };
    }, "session", calls);
    const admin = makeClient((call) => {
      const p = call.payload as { question_id: string; graded_at: string; points_awarded: number };
      state[p.question_id] = { graded_at: p.graded_at, points_awarded: p.points_awarded, answer_json: null };
      return { data: [{ id: "ans-new" }], error: null };
    }, "admin", calls);
    return { calls, session, admin, state };
  }

  const autoGradedQ1 = { graded_at: minutesAgo(5), points_awarded: 5, answer_json: "4" };

  it("S2: records a grade for a blank short-answer question by inserting a graded row (safe columns)", async () => {
    const { calls, session, admin } = setup({
      existing: { [Q1_ID]: autoGradedQ1, [Q3_ID]: { graded_at: null, points_awarded: null, answer_json: "text" } },
    });
    const res = await gradeQuizAttempt(session, {
      quizId: QUIZ_ID,
      attemptId: ATTEMPT_ID,
      graderUserId: GRADER_ID,
      isAdmin: false,
      adminClient: admin,
      body: {
        grades: [
          { questionId: Q2_ID, pointsAwarded: 0 },
          { questionId: Q3_ID, pointsAwarded: 3 },
        ],
      },
    });
    expect(res.status).toBe("ok");
    const ins = calls.find((c) => c.op === "insert" && c.table === "lms_quiz_answers");
    expect(ins?.client).toBe("admin");
    expect(ins?.selectCols).toBe(LMS_QUIZ_ANSWERS_SAFE_COLUMNS);
    expect(ins?.payload).toMatchObject({ attempt_id: ATTEMPT_ID, question_id: Q2_ID, answer_json: null, points_awarded: 0 });
    for (const c of calls.filter((c) => c.table === "lms_quiz_answers")) {
      expect(c.selectCols).toBe(LMS_QUIZ_ANSWERS_SAFE_COLUMNS);
    }
    if (res.status === "ok") {
      expect(res.data.attempt.status).toBe("graded");
      expect(res.data.pendingManualCount).toBe(0);
      expect(res.data.finalized).toBe(true);
    }
  });

  it("S2: returns a clear conflict instead of dropping the grade when no service client is available", async () => {
    const { session } = setup({ existing: { [Q1_ID]: autoGradedQ1 } });
    const res = await gradeQuizAttempt(session, {
      quizId: QUIZ_ID,
      attemptId: ATTEMPT_ID,
      graderUserId: GRADER_ID,
      isAdmin: false,
      body: { grades: [{ questionId: Q2_ID, pointsAwarded: 2 }], finalize: false },
    });
    expect(res.status).toBe("conflict");
    if (res.status === "conflict") expect(res.message).toContain(Q2_ID);
  });

  it("S1: refuses to finalize (409) while manual questions are still ungraded, listing them", async () => {
    const { calls, session, admin } = setup({
      existing: {
        [Q1_ID]: autoGradedQ1,
        [Q2_ID]: { graded_at: null, points_awarded: null, answer_json: "a" },
        [Q3_ID]: { graded_at: null, points_awarded: null, answer_json: "b" },
      },
    });
    const res = await gradeQuizAttempt(session, {
      quizId: QUIZ_ID,
      attemptId: ATTEMPT_ID,
      graderUserId: GRADER_ID,
      isAdmin: false,
      adminClient: admin,
      body: { grades: [{ questionId: Q2_ID, pointsAwarded: 4 }], finalize: true },
    });
    expect(res.status).toBe("conflict");
    if (res.status === "conflict") {
      expect(res.message).toContain("Cannot finalize");
      expect(res.message).toContain("1 manual question still needs grading");
      expect(res.message.length).toBeLessThanOrEqual(160);
      expect(res.pendingQuestionIds).toEqual([Q3_ID]);
      expect(res.pendingManualCount).toBe(1);
    }
    // The attempt row was never updated to graded.
    expect(calls.some((c) => c.table === "lms_quiz_attempts" && c.op === "update")).toBe(false);
  });

  it("S1: a blank short answer with no row at all also blocks finalizing", async () => {
    const { session, admin } = setup({ existing: { [Q1_ID]: autoGradedQ1 } });
    const res = await gradeQuizAttempt(session, {
      quizId: QUIZ_ID,
      attemptId: ATTEMPT_ID,
      graderUserId: GRADER_ID,
      isAdmin: false,
      adminClient: admin,
      body: {},
    });
    expect(res.status).toBe("conflict");
    if (res.status === "conflict") {
      expect(res.pendingQuestionIds).toEqual([Q2_ID, Q3_ID]);
      expect(res.pendingManualCount).toBe(2);
      expect(res.message.length).toBeLessThanOrEqual(160);
      expect(res.message).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    }
  });

  it("S1: finalize: false saves partial grades, keeps status submitted, and reports the pending count", async () => {
    const { session, admin } = setup({
      existing: {
        [Q1_ID]: autoGradedQ1,
        [Q2_ID]: { graded_at: null, points_awarded: null, answer_json: "a" },
        [Q3_ID]: { graded_at: null, points_awarded: null, answer_json: "b" },
      },
    });
    const res = await gradeQuizAttempt(session, {
      quizId: QUIZ_ID,
      attemptId: ATTEMPT_ID,
      graderUserId: GRADER_ID,
      isAdmin: false,
      adminClient: admin,
      body: { grades: [{ questionId: Q2_ID, pointsAwarded: 4 }], finalize: false },
    });
    expect(res.status).toBe("ok");
    if (res.status === "ok") {
      expect(res.data.attempt.status).toBe("submitted");
      expect(res.data.pendingManualCount).toBe(1);
      expect(res.data.pendingQuestionIds).toEqual([Q3_ID]);
      expect(res.data.finalized).toBe(false);
    }
  });

  it("finalizes to graded when every manual question is graded", async () => {
    const { calls, session, admin } = setup({
      existing: {
        [Q1_ID]: autoGradedQ1,
        [Q2_ID]: { graded_at: null, points_awarded: null, answer_json: "a" },
        [Q3_ID]: { graded_at: minutesAgo(1), points_awarded: 2, answer_json: "b" },
      },
    });
    const res = await gradeQuizAttempt(session, {
      quizId: QUIZ_ID,
      attemptId: ATTEMPT_ID,
      graderUserId: GRADER_ID,
      isAdmin: false,
      adminClient: admin,
      body: { grades: [{ questionId: Q2_ID, pointsAwarded: 4 }] },
    });
    expect(res.status).toBe("ok");
    if (res.status === "ok") {
      expect(res.data.attempt.status).toBe("graded");
      expect(res.data.pendingManualCount).toBe(0);
    }
    const upd = calls.find((c) => c.table === "lms_quiz_attempts" && c.op === "update");
    expect((upd?.payload as { status: string }).status).toBe("graded");
  });

  it("rejects an invalid grade entry before writing any grade", async () => {
    const { calls, session, admin } = setup({ existing: { [Q1_ID]: autoGradedQ1 } });
    const res = await gradeQuizAttempt(session, {
      quizId: QUIZ_ID,
      attemptId: ATTEMPT_ID,
      graderUserId: GRADER_ID,
      isAdmin: false,
      adminClient: admin,
      body: {
        grades: [
          { questionId: Q2_ID, pointsAwarded: 4 },
          { questionId: Q3_ID, pointsAwarded: 99 },
        ],
      },
    });
    expect(res.status).toBe("bad_request");
    expect(calls.some((c) => c.table === "lms_quiz_answers")).toBe(false);
  });
});

describe("audit logging for service-role close/reset (PR #921 N2)", () => {
  function setupAudit(opts: { auditError?: boolean; auditThrows?: boolean } = {}) {
    const calls: Call[] = [];
    const session = makeClient((call) => {
      if (call.table === "lms_quizzes") return { data: { id: QUIZ_ID, time_limit_minutes: 30 }, error: null };
      if (call.table === "lms_quiz_attempts") return { data: attemptRow(), error: null };
      return { data: null, error: null };
    }, "session", calls, () => ({ data: { attempt_id: ATTEMPT_ID, status: "submitted" }, error: null }));
    const admin = makeClient((call) => {
      if (call.table === "audit_logs") {
        if (opts.auditThrows) throw new Error("audit down");
        if (opts.auditError) return { data: null, error: { code: "42501", message: "denied" } };
        return { data: null, error: null };
      }
      return { data: [{ id: ATTEMPT_ID }], error: null };
    }, "admin", calls);
    return { calls, session, admin };
  }
  const base = { quizId: QUIZ_ID, attemptId: ATTEMPT_ID, actorUserId: GRADER_ID, isAdmin: false };

  it("records an audit_logs row on service-role reset with staff, quiz, attempt and student ids", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { calls, session, admin } = setupAudit();
    const res = await closeExpiredQuizAttempt(session, admin, { ...base, action: "reset" });
    expect(res.status).toBe("ok");
    const audit = calls.find((c) => c.table === "audit_logs");
    expect(audit?.client).toBe("admin");
    expect(audit?.op).toBe("insert");
    expect(audit?.payload).toMatchObject({
      user_id: GRADER_ID,
      action: "lms_quiz_attempt_reset",
      resource_type: "lms_quiz_attempts",
      resource_id: ATTEMPT_ID,
      changes: {
        action: "reset",
        quizId: QUIZ_ID,
        attemptId: ATTEMPT_ID,
        studentUserId: STUDENT_ID,
        staffUserId: GRADER_ID,
      },
    });
    expect(typeof (audit?.payload as { created_at: string }).created_at).toBe("string");
    // Audit is written after the delete succeeded.
    const delIdx = calls.findIndex((c) => c.op === "delete");
    const auditIdx = calls.findIndex((c) => c.table === "audit_logs");
    expect(auditIdx).toBeGreaterThan(delIdx);
    const logged = info.mock.calls.map((c) => String(c[0])).find((l) => l.includes("lms_quiz_attempt_reset"));
    expect(logged).toBeTruthy();
    expect(JSON.parse(logged!)).toMatchObject({ staffUserId: GRADER_ID, quizId: QUIZ_ID, attemptId: ATTEMPT_ID, studentUserId: STUDENT_ID, action: "reset" });
    info.mockRestore();
  });

  it("records an audit_logs row when staff close an expired attempt as submitted", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { calls, session, admin } = setupAudit();
    await closeExpiredQuizAttempt(session, admin, { ...base, action: "submit" });
    const audit = calls.find((c) => c.table === "audit_logs");
    expect(audit?.payload).toMatchObject({ user_id: GRADER_ID, action: "lms_quiz_attempt_closed", resource_id: ATTEMPT_ID });
    info.mockRestore();
  });

  it("does not write an audit row when the reset is rejected", async () => {
    const { calls, session, admin } = setupAudit();
    const res = await closeExpiredQuizAttempt(session, admin, { ...base, actorUserId: STUDENT_ID, action: "reset" });
    expect(res.status).toBe("forbidden");
    expect(calls.some((c) => c.table === "audit_logs")).toBe(false);
  });

  it("still succeeds when the audit insert fails or throws", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const opts of [{ auditError: true }, { auditThrows: true }]) {
      const { session, admin } = setupAudit(opts);
      const res = await closeExpiredQuizAttempt(session, admin, { ...base, action: "reset" });
      expect(res.status).toBe("ok");
    }
    expect(err).toHaveBeenCalled();
    info.mockRestore();
    err.mockRestore();
  });
});

describe("finalize 409 message length (PR #921 N3)", () => {
  it("stays <= 160 chars with many pending manual questions and no UUIDs", async () => {
    const ids = Array.from({ length: 40 }, (_, i) =>
      "33333333-3333-4333-8333-" + String(100000000000 + i)
    );
    const calls: Call[] = [];
    const submitted = attemptRow({ status: "submitted", submitted_at: minutesAgo(5) });
    const session = makeClient((call, mode) => {
      if (call.table === "lms_quizzes") return { data: { id: QUIZ_ID, passing_score_pct: 50 }, error: null };
      if (call.table === "lms_quiz_attempts") {
        if (mode === "single") return { data: submitted, error: null };
        return { data: submitted, error: null };
      }
      if (call.table === "lms_quiz_questions") {
        return { data: ids.map((id) => ({ id, points: 5, question_type: "short_answer" })), error: null };
      }
      if (call.table === "lms_quiz_question_keys") return { data: [], error: null };
      if (call.table === "lms_quiz_answers_view") return { data: [], error: null };
      return { data: [], error: null };
    }, "session", calls);
    const res = await gradeQuizAttempt(session, {
      quizId: QUIZ_ID,
      attemptId: ATTEMPT_ID,
      graderUserId: GRADER_ID,
      isAdmin: false,
      body: { finalize: true },
    });
    expect(res.status).toBe("conflict");
    if (res.status === "conflict") {
      expect(res.message.length).toBeLessThanOrEqual(160);
      expect(res.message).toContain("40 manual questions");
      expect(res.message).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
      expect(res.pendingManualCount).toBe(40);
      expect(res.pendingQuestionIds).toEqual(ids);
    }
    expect(calls.some((c) => c.table === "lms_quiz_attempts" && c.op === "update")).toBe(false);
  });
});
