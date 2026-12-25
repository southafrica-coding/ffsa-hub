import { NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/lms-wave-b/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/lms-wave-b/auth")>();
  return {
    ...actual,
    requireActiveWaveBUser: vi.fn(),
    resolveCourseAccess: vi.fn(),
    lookupQuizCourse: vi.fn(),
  };
});
vi.mock("@/app/api/lms/_lib/wave-b-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/api/lms/_lib/wave-b-server")>();
  return {
    ...actual,
    waveBAdminClient: vi.fn(() => ({ admin: true })),
  };
});
vi.mock("@/lib/lms-wave-b/quizzes", () => ({
  closeExpiredQuizAttempt: vi.fn(),
  submitQuizAttempt: vi.fn(),
}));

import { lookupQuizCourse, requireActiveWaveBUser, resolveCourseAccess } from "@/lib/lms-wave-b/auth";
import { closeExpiredQuizAttempt, submitQuizAttempt } from "@/lib/lms-wave-b/quizzes";
import { waveBErrorResponse, waveBResultToResponse } from "@/app/api/lms/_lib/wave-b-server";
import { POST as closeAttempt } from "./quizzes/[quizId]/attempts/[attemptId]/close/route";
import { POST as submitAttempt } from "./quizzes/[quizId]/attempts/[attemptId]/submit/route";

const QUIZ_ID = "11111111-1111-4111-8111-111111111111";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";
const COURSE_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "77777777-7777-4777-8777-777777777777";

const ctx = { params: Promise.resolve({ quizId: QUIZ_ID, attemptId: ATTEMPT_ID }) };

function access(overrides: Record<string, unknown> = {}) {
  return {
    status: "ok" as const,
    access: {
      courseId: COURSE_ID,
      programId: "p1",
      coursePublished: true,
      canManage: true,
      canGrade: true,
      canViewStaff: true,
      isAdmin: false,
      isEnrolledStudent: false,
      enrollmentId: null,
      ...overrides,
    },
  };
}

function closeReq(body?: string) {
  return new Request(`http://localhost/api/lms/quizzes/${QUIZ_ID}/attempts/${ATTEMPT_ID}/close`, {
    method: "POST",
    ...(body !== undefined ? { body } : {}),
  });
}

describe("POST /api/lms/quizzes/[quizId]/attempts/[attemptId]/close", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireActiveWaveBUser).mockResolvedValue({ supabase: {} as never, userId: USER_ID });
    vi.mocked(lookupQuizCourse).mockResolvedValue({ status: "ok", courseId: COURSE_ID });
    vi.mocked(resolveCourseAccess).mockResolvedValue(access() as never);
    vi.mocked(closeExpiredQuizAttempt).mockResolvedValue({
      status: "ok",
      data: { action: "reset", quizId: QUIZ_ID, attemptId: ATTEMPT_ID, studentUserId: "s", deleted: true },
    });
  });

  it("returns 401 when unauthenticated", async () => {
    vi.mocked(requireActiveWaveBUser).mockResolvedValue({
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    });
    const res = await closeAttempt(closeReq(), ctx);
    expect(res.status).toBe(401);
    expect(closeExpiredQuizAttempt).not.toHaveBeenCalled();
  });

  it("returns 403 for callers who cannot grade (e.g. students)", async () => {
    vi.mocked(resolveCourseAccess).mockResolvedValue(
      access({ canManage: false, canGrade: false, canViewStaff: false, isEnrolledStudent: true }) as never
    );
    const res = await closeAttempt(closeReq(), ctx);
    expect(res.status).toBe(403);
    expect(closeExpiredQuizAttempt).not.toHaveBeenCalled();
  });

  it.each([
    ["no body", undefined],
    ["empty body", ""],
    ["{}", "{}"],
    ["null action", JSON.stringify({ action: null })],
  ])("returns 400 and never resets when action is missing (%s)", async (_label, body) => {
    const res = await closeAttempt(closeReq(body as string | undefined), ctx);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("bad_request");
    expect(json.message).toMatch(/action is required/);
    expect(closeExpiredQuizAttempt).not.toHaveBeenCalled();
  });

  it("accepts explicit action reset", async () => {
    const res = await closeAttempt(closeReq(JSON.stringify({ action: "reset" })), ctx);
    expect(res.status).toBe(200);
    expect(closeExpiredQuizAttempt).toHaveBeenCalledWith(
      expect.anything(),
      { admin: true },
      expect.objectContaining({ quizId: QUIZ_ID, attemptId: ATTEMPT_ID, actorUserId: USER_ID, action: "reset" })
    );
    expect(await res.json()).toMatchObject({ action: "reset", deleted: true });
  });

  it("accepts action submit", async () => {
    const res = await closeAttempt(closeReq(JSON.stringify({ action: "submit" })), ctx);
    expect(res.status).toBe(200);
    expect(closeExpiredQuizAttempt).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ action: "submit" })
    );
  });

  it("rejects an unknown action with 400", async () => {
    const res = await closeAttempt(closeReq(JSON.stringify({ action: "delete" })), ctx);
    expect(res.status).toBe(400);
    expect(closeExpiredQuizAttempt).not.toHaveBeenCalled();
  });

  it("returns 400 for invalid ids", async () => {
    const res = await closeAttempt(closeReq(), {
      params: Promise.resolve({ quizId: "bad", attemptId: ATTEMPT_ID }),
    });
    expect(res.status).toBe(400);
  });

  it("maps a conflict result to 409", async () => {
    vi.mocked(closeExpiredQuizAttempt).mockResolvedValue({ status: "conflict", message: "still within its time limit" });
    const res = await closeAttempt(closeReq(JSON.stringify({ action: "reset" })), ctx);
    expect(res.status).toBe(409);
  });
});

describe("student submit time-limit mapping", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireActiveWaveBUser).mockResolvedValue({ supabase: {} as never, userId: USER_ID });
    vi.mocked(lookupQuizCourse).mockResolvedValue({ status: "ok", courseId: COURSE_ID });
    vi.mocked(resolveCourseAccess).mockResolvedValue(access({ isEnrolledStudent: true, enrollmentId: "e1" }) as never);
  });

  it("returns 409 time_limit_exceeded with instructor guidance", async () => {
    vi.mocked(submitQuizAttempt).mockResolvedValue({
      status: "time_limit_exceeded",
      message: "The quiz time limit has expired, so this attempt could not be submitted. Your saved answers are kept. Ask your instructor to close or reset this attempt.",
    });
    const res = await submitAttempt(
      new Request(`http://localhost/api/lms/quizzes/${QUIZ_ID}/attempts/${ATTEMPT_ID}/submit`, { method: "POST" }),
      ctx
    );
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error).toBe("time_limit_exceeded");
    expect(json.message).toMatch(/instructor/);
  });

  it("maps a raw DB time-limit error to 409 instead of the generic constraint message", async () => {
    const res = waveBErrorResponse({ code: "23514", message: "quiz time limit exceeded" }, "quiz submission");
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("time_limit_exceeded");

    const other = waveBErrorResponse({ code: "23514", message: "quiz due date has passed" }, "quiz");
    expect(other.status).toBe(400);

    const mapped = waveBResultToResponse({ status: "time_limit_exceeded", message: "x" }, "quiz submission");
    expect(mapped.status).toBe(409);
  });
});

describe("finalize 409 conflict carries structured pending fields", () => {
  it("includes pendingManualCount and pendingQuestionIds in the 409 body", async () => {
    const res = waveBResultToResponse(
      { status: "conflict", message: "Cannot finalize: 2 manual questions still need grading.", pendingManualCount: 2, pendingQuestionIds: ["a", "b"] },
      "quiz grading"
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "conflict",
      message: "Cannot finalize: 2 manual questions still need grading.",
      pendingManualCount: 2,
      pendingQuestionIds: ["a", "b"],
    });
  });

  it("leaves other conflicts unchanged", async () => {
    const res = waveBResultToResponse({ status: "conflict", message: "x" }, "quiz");
    expect(await res.json()).toEqual({ error: "conflict", message: "x" });
  });
});
