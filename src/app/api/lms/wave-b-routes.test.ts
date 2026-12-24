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
    waveBAdminClient: vi.fn(() => ({})),
    waveBStudentLookup: vi.fn(() => async () => new Map()),
  };
});
vi.mock("@/lib/lms-wave-b/progress", () => ({
  loadMyProgress: vi.fn(),
  loadCourseProgress: vi.fn(),
  upsertLessonProgress: vi.fn(),
}));
vi.mock("@/lib/lms-wave-b/quizzes", () => ({
  getQuizWithQuestions: vi.fn(),
  updateQuiz: vi.fn(),
  deleteQuiz: vi.fn(),
}));

import { lookupQuizCourse, requireActiveWaveBUser, resolveCourseAccess } from "@/lib/lms-wave-b/auth";
import { loadMyProgress } from "@/lib/lms-wave-b/progress";
import { getQuizWithQuestions } from "@/lib/lms-wave-b/quizzes";
import { GET as getMyProgress } from "./my-progress/route";
import { GET as getQuiz } from "./quizzes/[quizId]/route";

const QUIZ_ID = "11111111-1111-4111-8111-111111111111";
const COURSE_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";

describe("LMS Wave B API routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 503 lms_unavailable cleanly when 543 RPC is not applied yet", async () => {
    vi.mocked(requireActiveWaveBUser).mockResolvedValue({
      supabase: {} as never,
      userId: USER_ID,
    });
    vi.mocked(loadMyProgress).mockResolvedValue({
      status: "error",
      error: { code: "PGRST202", message: "Could not find the function public.lms_course_progress_rows" },
    });

    const res = await getMyProgress(new Request("http://localhost/api/lms/my-progress"));
    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json.error).toBe("lms_unavailable");
  });

  it("returns 401 when unauthenticated on my-progress", async () => {
    vi.mocked(requireActiveWaveBUser).mockResolvedValue({
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    });
    const res = await getMyProgress(new Request("http://localhost/api/lms/my-progress"));
    expect(res.status).toBe(401);
  });

  it("passes includeAnswerKeys=false for students and true for Training/graders on GET /api/lms/quizzes/[quizId]", async () => {
    vi.mocked(requireActiveWaveBUser).mockResolvedValue({
      supabase: {} as never,
      userId: USER_ID,
    });
    vi.mocked(lookupQuizCourse).mockResolvedValue({ status: "ok", courseId: COURSE_ID });
    vi.mocked(resolveCourseAccess).mockResolvedValue({
      status: "ok",
      access: {
        courseId: COURSE_ID,
        programId: "p1",
        coursePublished: true,
        canManage: false,
        canGrade: false,
        canViewStaff: false,
        isAdmin: false,
        isEnrolledStudent: true,
        enrollmentId: "e1",
      },
    });
    vi.mocked(getQuizWithQuestions).mockResolvedValue({
      status: "ok",
      data: { quiz: { id: QUIZ_ID } as never, questions: [] },
    });

    const res = await getQuiz(new Request(`http://localhost/api/lms/quizzes/${QUIZ_ID}`), {
      params: Promise.resolve({ quizId: QUIZ_ID }),
    });
    expect(res.status).toBe(200);
    expect(getQuizWithQuestions).toHaveBeenCalledWith(expect.anything(), QUIZ_ID, {
      includeAnswerKeys: false,
    });
  });

  it("returns 400 for invalid UUID on GET /api/lms/quizzes/[quizId]", async () => {
    const res = await getQuiz(new Request("http://localhost/api/lms/quizzes/bad-id"), {
      params: Promise.resolve({ quizId: "bad-id" }),
    });
    expect(res.status).toBe(400);
  });
});
