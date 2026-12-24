import { describe, expect, it, vi } from "vitest";
import {
  classifyStudentTrackStatus,
  createCourseModuleApi,
  createCourseQuizApi,
  createLessonAttachmentApi,
  createModuleLessonApi,
  createQuizQuestionApi,
  deleteCourseModuleApi,
  deleteLessonAttachmentApi,
  deleteModuleLessonApi,
  deleteQuizApi,
  deleteQuizQuestionApi,
  formatFriendlyWaveBError,
  getMyProgressApi,
  getQuizAttemptDetailApi,
  getStaffCourseProgressApi,
  getStaffQuizApi,
  getStudentQuizApi,
  gradeQuizAttemptApi,
  listCourseModulesApi,
  listCourseQuizzesApi,
  listQuizAttemptsApi,
  reorderCourseModulesApi,
  reorderLessonAttachmentsApi,
  reorderModuleLessonsApi,
  reorderQuizQuestionsApi,
  saveQuizAttemptAnswersApi,
  startQuizAttemptApi,
  submitQuizAttemptApi,
  updateCourseModuleApi,
  updateModuleLessonApi,
  updateQuizApi,
  updateQuizQuestionApi,
  validateLessonLinkUrl,
  validateVideoEmbedUrl,
  type FetchLike,
} from "./lms-wave-b-client";

function mockFetch(status: number, body: unknown) {
  const spy = vi.fn<FetchLike>(async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    })
  );
  return spy;
}

describe("lms-wave-b-client — PR #906 contract verification", () => {
  it("calls all module, lesson, and attachment endpoints with exact PR #906 camelCase payloads", async () => {
    const f1 = mockFetch(200, { courseId: "c1", modules: [] });
    await listCourseModulesApi("c1", f1);
    expect(f1).toHaveBeenCalledWith("/api/lms/courses/c1/modules", expect.objectContaining({ method: "GET" }));

    const f2 = mockFetch(201, { id: "m1", title: "Week 1" });
    await createCourseModuleApi("c1", { title: "Week 1", published: true }, f2);
    expect(f2).toHaveBeenCalledWith(
      "/api/lms/courses/c1/modules",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ title: "Week 1", published: true }),
      })
    );

    const f3 = mockFetch(200, { reordered: ["m2", "m1"] });
    await reorderCourseModulesApi("c1", ["m2", "m1"], f3);
    expect(f3).toHaveBeenCalledWith(
      "/api/lms/courses/c1/modules/reorder",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ ids: ["m2", "m1"] }) })
    );

    const f4 = mockFetch(200, { id: "m1", published: false });
    await updateCourseModuleApi("m1", { published: false }, f4);
    expect(f4).toHaveBeenCalledWith(
      "/api/lms/modules/m1",
      expect.objectContaining({ method: "PATCH", body: JSON.stringify({ published: false }) })
    );

    const f5 = mockFetch(200, { deleted: true, id: "m1" });
    await deleteCourseModuleApi("m1", f5);
    expect(f5).toHaveBeenCalledWith("/api/lms/modules/m1", expect.objectContaining({ method: "DELETE" }));

    const f6 = mockFetch(201, { id: "l1", title: "Intro" });
    await createModuleLessonApi(
      "m1",
      { title: "Intro", contentType: "rich_text", body: "Welcome", published: true },
      f6
    );
    expect(f6).toHaveBeenCalledWith(
      "/api/lms/modules/m1/lessons",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          title: "Intro",
          contentType: "rich_text",
          body: "Welcome",
          published: true,
        }),
      })
    );

    const f7 = mockFetch(200, { reordered: ["l2", "l1"] });
    await reorderModuleLessonsApi("m1", ["l2", "l1"], f7);
    expect(f7).toHaveBeenCalledWith(
      "/api/lms/modules/m1/lessons/reorder",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ ids: ["l2", "l1"] }) })
    );

    const f8 = mockFetch(200, { id: "l1", title: "Intro 2" });
    await updateModuleLessonApi("l1", { title: "Intro 2" }, f8);
    expect(f8).toHaveBeenCalledWith(
      "/api/lms/lessons/l1",
      expect.objectContaining({ method: "PATCH", body: JSON.stringify({ title: "Intro 2" }) })
    );

    const f9 = mockFetch(200, { deleted: true, id: "l1" });
    await deleteModuleLessonApi("l1", f9);
    expect(f9).toHaveBeenCalledWith("/api/lms/lessons/l1", expect.objectContaining({ method: "DELETE" }));

    const f10 = mockFetch(201, { id: "a1" });
    await createLessonAttachmentApi(
      "l1",
      {
        kind: "video_embed",
        title: "Session 1",
        provider: "youtube",
        embedUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      },
      f10
    );
    expect(f10).toHaveBeenCalledWith(
      "/api/lms/lessons/l1/attachments",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          kind: "video_embed",
          title: "Session 1",
          provider: "youtube",
          embedUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        }),
      })
    );

    const f11 = mockFetch(200, { reordered: ["a2", "a1"] });
    await reorderLessonAttachmentsApi("l1", ["a2", "a1"], f11);
    expect(f11).toHaveBeenCalledWith(
      "/api/lms/lessons/l1/attachments",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ ids: ["a2", "a1"] }) })
    );

    const f12 = mockFetch(200, { deleted: true, id: "a1" });
    await deleteLessonAttachmentApi("l1", "a1", f12);
    expect(f12).toHaveBeenCalledWith(
      "/api/lms/lessons/l1/attachments/a1",
      expect.objectContaining({ method: "DELETE" })
    );
  });

  it("calls all quiz, question, attempt, submit, and grade endpoints with exact PR #906 camelCase payloads", async () => {
    const f1 = mockFetch(200, { courseId: "c1", quizzes: [] });
    await listCourseQuizzesApi("c1", { status: "published" }, f1);
    expect(f1).toHaveBeenCalledWith(
      "/api/lms/courses/c1/quizzes?status=published",
      expect.objectContaining({ method: "GET" })
    );

    const f2 = mockFetch(201, { id: "qz1" });
    await createCourseQuizApi("c1", { title: "Check-in", passingScorePct: 70 }, f2);
    expect(f2).toHaveBeenCalledWith(
      "/api/lms/courses/c1/quizzes",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ title: "Check-in", passingScorePct: 70 }),
      })
    );

    const f3 = mockFetch(200, { quiz: { id: "qz1" }, questions: [] });
    await getStaffQuizApi("qz1", f3);
    expect(f3).toHaveBeenCalledWith("/api/lms/quizzes/qz1", expect.objectContaining({ method: "GET" }));

    const f4 = mockFetch(200, { id: "qz1", status: "published" });
    await updateQuizApi("qz1", { status: "published" }, f4);
    expect(f4).toHaveBeenCalledWith(
      "/api/lms/quizzes/qz1",
      expect.objectContaining({ method: "PATCH", body: JSON.stringify({ status: "published" }) })
    );

    const f5 = mockFetch(200, { deleted: true, id: "qz1" });
    await deleteQuizApi("qz1", f5);
    expect(f5).toHaveBeenCalledWith("/api/lms/quizzes/qz1", expect.objectContaining({ method: "DELETE" }));

    const f6 = mockFetch(201, { id: "q1" });
    await createQuizQuestionApi(
      "qz1",
      {
        questionType: "multiple_choice",
        prompt: "What is 2+2?",
        optionsJson: ["3", "4"],
        points: 2,
        correctAnswerJson: "4",
      },
      f6
    );
    expect(f6).toHaveBeenCalledWith(
      "/api/lms/quizzes/qz1/questions",
      expect.objectContaining({ method: "POST" })
    );

    const f7 = mockFetch(200, { id: "q1" });
    await updateQuizQuestionApi("qz1", "q1", { points: 3 }, f7);
    expect(f7).toHaveBeenCalledWith(
      "/api/lms/quizzes/qz1/questions/q1",
      expect.objectContaining({ method: "PATCH", body: JSON.stringify({ points: 3 }) })
    );

    const f8 = mockFetch(200, { reordered: ["q2", "q1"] });
    await reorderQuizQuestionsApi("qz1", ["q2", "q1"], f8);
    expect(f8).toHaveBeenCalledWith(
      "/api/lms/quizzes/qz1/questions",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ ids: ["q2", "q1"] }) })
    );

    const f9 = mockFetch(200, { deleted: true, id: "q1" });
    await deleteQuizQuestionApi("qz1", "q1", f9);
    expect(f9).toHaveBeenCalledWith(
      "/api/lms/quizzes/qz1/questions/q1",
      expect.objectContaining({ method: "DELETE" })
    );

    const f10 = mockFetch(200, { quizId: "qz1", attempts: [] });
    await listQuizAttemptsApi("qz1", { needsGrading: true }, f10);
    expect(f10).toHaveBeenCalledWith(
      "/api/lms/quizzes/qz1/attempts?needsGrading=true",
      expect.objectContaining({ method: "GET" })
    );

    const f11 = mockFetch(201, { id: "att1" });
    await startQuizAttemptApi("qz1", f11);
    expect(f11).toHaveBeenCalledWith(
      "/api/lms/quizzes/qz1/attempts",
      expect.objectContaining({ method: "POST" })
    );

    const f12 = mockFetch(200, { attempt: { id: "att1" }, answers: [] });
    await getQuizAttemptDetailApi("qz1", "att1", f12);
    expect(f12).toHaveBeenCalledWith(
      "/api/lms/quizzes/qz1/attempts/att1",
      expect.objectContaining({ method: "GET" })
    );

    const f13 = mockFetch(200, { attemptId: "att1", saved: [] });
    await saveQuizAttemptAnswersApi("qz1", "att1", [{ questionId: "q1", answerJson: "4" }], f13);
    expect(f13).toHaveBeenCalledWith(
      "/api/lms/quizzes/qz1/attempts/att1/answers",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify({ answers: [{ questionId: "q1", answerJson: "4" }] }),
      })
    );

    const f14 = mockFetch(200, { attempt: { id: "att1" }, autoGrade: {}, answers: [] });
    await submitQuizAttemptApi("qz1", "att1", [{ questionId: "q1", answerJson: "4" }], f14);
    expect(f14).toHaveBeenCalledWith(
      "/api/lms/quizzes/qz1/attempts/att1/submit",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ answers: [{ questionId: "q1", answerJson: "4" }] }),
      })
    );

    const f15 = mockFetch(200, { attempt: { id: "att1" }, answers: [] });
    await gradeQuizAttemptApi(
      "qz1",
      "att1",
      {
        grades: [{ questionId: "q1", pointsAwarded: 2, isCorrect: true, feedback: "Great!" }],
        finalize: true,
      },
      f15
    );
    expect(f15).toHaveBeenCalledWith(
      "/api/lms/quizzes/qz1/attempts/att1/grade",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          grades: [{ questionId: "q1", pointsAwarded: 2, isCorrect: true, feedback: "Great!" }],
          finalize: true,
        }),
      })
    );
  });

  it("calls staff and student progress endpoints verbatim", async () => {
    const f1 = mockFetch(200, { courseId: "c1", viewerRole: "staff", summary: {}, students: [] });
    await getStaffCourseProgressApi("c1", f1);
    expect(f1).toHaveBeenCalledWith(
      "/api/lms/courses/c1/progress",
      expect.objectContaining({ method: "GET" })
    );

    const f2 = mockFetch(200, { summary: {}, courses: [] });
    await getMyProgressApi(f2);
    expect(f2).toHaveBeenCalledWith("/api/lms/my-progress", expect.objectContaining({ method: "GET" }));
  });

  it("strips any unexpected answerKey property in getStudentQuizApi", async () => {
    const f = mockFetch(200, {
      quiz: { id: "qz1", title: "Quiz" },
      questions: [
        {
          id: "q1",
          quizId: "qz1",
          questionType: "multiple_choice",
          prompt: "Pick one",
          optionsJson: ["A", "B"],
          points: 1,
          sortOrder: 0,
          createdBy: null,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          answerKey: { correctAnswerJson: "SECRET_ANSWER" },
        },
      ],
    });
    const res = await getStudentQuizApi("qz1", f);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect("answerKey" in res.data.questions[0]).toBe(false);
    }
  });

  it("maps 503 lms_unavailable cleanly", async () => {
    const f = mockFetch(503, { error: "lms_unavailable", message: "LMS Wave B is not available yet." });
    const res = await listCourseModulesApi("c1", f);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.isUnavailable).toBe(true);
      expect(res.error.status).toBe(503);
    }
    expect(formatFriendlyWaveBError(403, "forbidden").isUnavailable).toBe(false);
  });

  it("enforces https YouTube, Vimeo, and Loom URLs for video embeds", () => {
    expect(validateVideoEmbedUrl("https://www.youtube.com/watch?v=abc123")).toEqual({
      ok: true,
      url: "https://www.youtube.com/watch?v=abc123",
      provider: "youtube",
    });
    expect(validateVideoEmbedUrl("https://player.vimeo.com/video/123456")).toEqual({
      ok: true,
      url: "https://player.vimeo.com/video/123456",
      provider: "vimeo",
    });
    expect(validateVideoEmbedUrl("https://www.loom.com/share/abc123")).toEqual({
      ok: true,
      url: "https://www.loom.com/share/abc123",
      provider: "loom",
    });

    expect(validateVideoEmbedUrl("http://www.youtube.com/watch?v=abc123").ok).toBe(false);
    expect(validateVideoEmbedUrl("javascript:alert(1)").ok).toBe(false);
    expect(validateVideoEmbedUrl("https://evil.example.com/embed/1").ok).toBe(false);

    expect(validateLessonLinkUrl("https://bibleproject.com/explore").ok).toBe(true);
    expect(validateLessonLinkUrl("javascript:alert(1)").ok).toBe(false);
  });

  it("v3 S-link: lesson links must use https:// and reject http://", () => {
    expect(validateLessonLinkUrl("https://bibleproject.com/explore")).toEqual({
      ok: true,
      url: "https://bibleproject.com/explore",
    });
    const insecure = validateLessonLinkUrl("http://bibleproject.com/explore");
    expect(insecure.ok).toBe(false);
    if (!insecure.ok) {
      expect(insecure.error).toContain("https://");
      expect(insecure.error).not.toContain("or http://");
    }
    const invalid = validateLessonLinkUrl("not a url");
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error).not.toContain("http://");
  });

  it("v3 S-link: constraint errors get a generic message that doesn't mention quiz deadlines", () => {
    const err = formatFriendlyWaveBError(400, "invalid_request", "Request violated a data constraint.");
    expect(err.message).not.toMatch(/data constraint/i);
    expect(err.message).not.toMatch(/quiz|time limit|due date/i);
    expect(err.message).toContain("Check what you entered");
  });

  it("classifies student track status accurately", () => {
    const now = Date.parse("2026-12-20T12:00:00Z");
    expect(
      classifyStudentTrackStatus(
        { totalLessons: 6, completedLessons: 6, completionPct: 100, lastActivityAt: "2026-12-19T00:00:00Z" },
        now
      )
    ).toBe("completed");
    expect(
      classifyStudentTrackStatus(
        { totalLessons: 6, completedLessons: 0, completionPct: 0, lastActivityAt: null },
        now
      )
    ).toBe("not_started");
    expect(
      classifyStudentTrackStatus(
        { totalLessons: 6, completedLessons: 4, completionPct: 66, lastActivityAt: "2026-12-19T00:00:00Z" },
        now
      )
    ).toBe("on_track");
    expect(
      classifyStudentTrackStatus(
        { totalLessons: 6, completedLessons: 2, completionPct: 33, lastActivityAt: "2026-12-01T00:00:00Z" },
        now
      )
    ).toBe("behind");
  });
});
