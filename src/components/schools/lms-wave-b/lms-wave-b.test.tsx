/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

import { CourseBuilder } from "./course-builder";
import { StaffCourseProgress } from "./staff-course-progress";
import { StaffQuizDetail } from "./staff-quiz-detail";
import { StudentMyProgress } from "./student-my-progress";
import { StudentQuizRunner } from "./student-quiz-runner";
import type {
  CourseModule,
  MyProgressSummary,
  Quiz,
  QuizAttempt,
  StaffCourseProgressSummary,
  StaffQuizQuestion,
  StudentQuizQuestion,
} from "@/lib/schools/lms-wave-b-client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement | null = null;
let root: Root | null = null;

function renderNode(node: ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root?.render(node);
  });
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  host = null;
  root = null;
  vi.restoreAllMocks();
});

const sampleModules: CourseModule[] = [
  {
    id: "m1",
    courseId: "c1",
    title: "Week 1 · Prayer Foundations",
    sortOrder: 0,
    published: true,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    unlockState: { unlocked: true, reason: "first_module", prerequisiteModuleId: null },
    lessons: [
      {
        id: "l1",
        moduleId: "m1",
        title: "Welcome Reading",
        contentType: "rich_text",
        body: "Read chapter 1 before Monday.",
        linkUrl: null,
        sortOrder: 0,
        published: true,
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
        attachments: [],
      },
    ],
  },
];

describe("Training LMS Wave B UI components", () => {
  it("CourseBuilder renders modules, lessons, and rejects non-https video URLs cleanly", () => {
    const view = renderNode(
      <CourseBuilder
        slug="training"
        courseId="c1"
        courseTitle="DTS Foundations"
        initialModules={sampleModules}
      />
    );

    expect(view.textContent).toContain("Week 1 · Prayer Foundations");
    expect(view.textContent).toContain("Welcome Reading");

    const attachBtn = Array.from(view.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Attachments (0)")
    );
    expect(attachBtn).toBeTruthy();
    act(() => {
      attachBtn?.click();
    });

    const titleInput = view.querySelector<HTMLInputElement>('input[placeholder*="Attachment title"]');
    const urlInput = view.querySelector<HTMLInputElement>('input[placeholder*="youtube.com"]');
    expect(titleInput).toBeTruthy();
    expect(urlInput).toBeTruthy();

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(titleInput, "Session Video");
      titleInput?.dispatchEvent(new Event("input", { bubbles: true }));
      setter?.call(urlInput, "http://youtube.com/watch?v=insecure");
      urlInput?.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const submitBtn = Array.from(view.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Save attachment")
    );
    act(() => {
      submitBtn?.click();
    });

    const alertEl = view.querySelector('[role="alert"]');
    expect(alertEl?.textContent).toContain("https://");
  });

  it("StaffQuizDetail renders staff-only answer key and attempts/grading tab", () => {
    const quiz: Quiz = {
      id: "qz1",
      courseId: "c1",
      moduleId: null,
      lessonId: null,
      title: "Week 1 Check-in",
      instructions: "Answer thoughtfully.",
      status: "published",
      timeLimitMinutes: 20,
      maxAttempts: 2,
      passingScorePct: 70,
      shuffleQuestions: false,
      showAnswersAfterSubmit: true,
      dueAt: null,
      createdBy: null,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
    };
    const staffQuestions: StaffQuizQuestion[] = [
      {
        id: "q1",
        quizId: "qz1",
        questionType: "multiple_choice",
        prompt: "Which practice opens each morning?",
        optionsJson: ["Intercession", "Administration"],
        points: 2,
        sortOrder: 0,
        createdBy: null,
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
        answerKey: {
          questionId: "q1",
          correctAnswerJson: "Intercession",
          explanation: "Every morning begins in the prayer room.",
          updatedBy: null,
          createdAt: "2026-12-01T00:00:00Z",
          updatedAt: "2026-12-01T00:00:00Z",
        },
      },
    ];

    const view = renderNode(
      <StaffQuizDetail
        slug="training"
        courseId="c1"
        quizId="qz1"
        initialQuiz={quiz}
        initialQuestions={staffQuestions}
        initialAttempts={[]}
      />
    );

    expect(view.textContent).toContain("Staff key:");
    expect(view.textContent).toContain("Intercession");
  });

  it("StudentQuizRunner renders questions and NEVER references or displays answerKey", () => {
    const quiz: Quiz = {
      id: "qz1",
      courseId: "c1",
      moduleId: null,
      lessonId: null,
      title: "Week 1 Check-in",
      instructions: "Answer thoughtfully.",
      status: "published",
      timeLimitMinutes: 20,
      maxAttempts: 2,
      passingScorePct: 70,
      shuffleQuestions: false,
      showAnswersAfterSubmit: true,
      dueAt: null,
      createdBy: null,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
    };
    const questions: StudentQuizQuestion[] = [
      {
        id: "q1",
        quizId: "qz1",
        questionType: "multiple_choice",
        prompt: "Which practice opens each morning?",
        optionsJson: ["Intercession", "Administration"],
        points: 2,
        sortOrder: 0,
        createdBy: null,
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
      },
    ];
    const activeAttempt: QuizAttempt = {
      id: "att1",
      quizId: "qz1",
      enrollmentId: "enr1",
      studentUserId: "u1",
      attemptNo: 1,
      status: "in_progress",
      startedAt: "2026-12-20T08:00:00Z",
      submittedAt: null,
      scorePoints: null,
      maxPoints: 2,
      percentage: null,
      passed: null,
      gradedBy: null,
      gradedAt: null,
      createdAt: "2026-12-20T08:00:00Z",
      updatedAt: "2026-12-20T08:00:00Z",
    };

    const view = renderNode(
      <StudentQuizRunner
        enrollmentId="enr1"
        quizId="qz1"
        programLabel="DTS · Discipleship Training School"
        initialQuiz={quiz}
        initialQuestions={questions}
        initialAttempts={[activeAttempt]}
        initialActiveAttempt={activeAttempt}
      />
    );

    expect(view.textContent).toContain("Which practice opens each morning?");
    expect(view.textContent).not.toContain("Staff key");
    expect(view.textContent).not.toContain("answerKey");
  });

  it("StaffCourseProgress filters students by search query", () => {
    const progress: StaffCourseProgressSummary = {
      courseId: "c1",
      viewerRole: "staff",
      summary: { enrolledStudents: 2, completedStudents: 1, averageCompletionPct: 65 },
      students: [
        {
          programId: "p1",
          programName: "DTS",
          courseId: "c1",
          courseTitle: "Foundations",
          enrollmentId: "e1",
          studentUserId: "u1",
          firstName: "Thabo",
          lastName: "Mokoena",
          preferredName: null,
          displayName: "Thabo Mokoena",
          email: "thabo@example.test",
          enrollmentStatus: "active",
          viewerRole: "staff",
          totalLessons: 4,
          completedLessons: 4,
          inProgressLessons: 0,
          notStartedLessons: 0,
          completionPct: 100,
          lastActivityAt: "2026-12-20T08:00:00Z",
        },
        {
          programId: "p1",
          programName: "DTS",
          courseId: "c1",
          courseTitle: "Foundations",
          enrollmentId: "e2",
          studentUserId: "u2",
          firstName: "Annelize",
          lastName: "Venter",
          preferredName: null,
          displayName: "Annelize Venter",
          email: "annelize@example.test",
          enrollmentStatus: "active",
          viewerRole: "staff",
          totalLessons: 4,
          completedLessons: 1,
          inProgressLessons: 1,
          notStartedLessons: 2,
          completionPct: 25,
          lastActivityAt: "2026-12-01T08:00:00Z",
        },
      ],
    };

    const view = renderNode(
      <StaffCourseProgress
        slug="training"
        courseId="c1"
        courseTitle="Foundations"
        initialProgress={progress}
        initialModules={sampleModules}
      />
    );

    expect(view.textContent).toContain("Thabo Mokoena");
    const searchInput = view.querySelector<HTMLInputElement>('input[type="search"]');
    expect(searchInput).toBeTruthy();

    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(searchInput, "Annelize");
      searchInput?.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(view.textContent).not.toContain("Thabo Mokoena");
    expect(view.textContent).toContain("Annelize Venter");
  });

  it("StudentMyProgress renders progress and calm 503 lms_unavailable fallback", async () => {
    const myProgress: MyProgressSummary = {
      summary: {
        totalCourses: 1,
        completedCourses: 0,
        totalLessons: 4,
        completedLessons: 2,
        overallCompletionPct: 50,
      },
      courses: [
        {
          programId: "p1",
          programName: "DTS",
          courseId: "c1",
          courseTitle: "Foundations",
          enrollmentId: "e1",
          studentUserId: "u1",
          firstName: "Sipho",
          lastName: "Dlamini",
          preferredName: null,
          displayName: "Sipho Dlamini",
          email: null,
          enrollmentStatus: "active",
          viewerRole: "student",
          totalLessons: 4,
          completedLessons: 2,
          inProgressLessons: 1,
          notStartedLessons: 1,
          completionPct: 50,
          lastActivityAt: "2026-12-20T08:00:00Z",
        },
      ],
    };

    const view = renderNode(
      <StudentMyProgress
        enrollmentId="e1"
        programLabel="DTS · Discipleship Training School"
        initialProgress={myProgress}
        initialCourseModules={{ c1: sampleModules }}
      />
    );

    expect(view.textContent).toContain("Foundations");
    expect(view.textContent).toContain("2 remaining");

    act(() => root?.unmount());
    host?.remove();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ error: "lms_unavailable" }), { status: 503 })
      )
    );

    const view2 = renderNode(<StudentMyProgress enrollmentId="e1" />);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(view2.textContent).toContain("My progress is not active yet");
  });
});

// ───────────── PR #908 v2 review fixes (M2, M3, S1–S5) ─────────────

const flush = async () => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
};

function buttonsByText(view: HTMLElement, text: string) {
  return Array.from(view.querySelectorAll("button")).filter((b) => b.textContent?.trim() === text);
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const v2Quiz: Quiz = {
  id: "qz1",
  courseId: "c1",
  moduleId: null,
  lessonId: null,
  title: "Week 1 Check-in",
  instructions: null,
  status: "published",
  timeLimitMinutes: 10,
  maxAttempts: 2,
  passingScorePct: 70,
  shuffleQuestions: false,
  showAnswersAfterSubmit: false,
  dueAt: null,
  createdBy: null,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
};

function v2Attempt(status: QuizAttempt["status"], startedAt = "2026-12-20T08:00:00Z"): QuizAttempt {
  return {
    id: "att1",
    quizId: "qz1",
    enrollmentId: "enr1",
    studentUserId: "u1",
    attemptNo: 1,
    status,
    startedAt,
    submittedAt: status === "in_progress" ? null : "2026-12-20T08:05:00Z",
    scorePoints: status === "in_progress" ? null : 2,
    maxPoints: 7,
    percentage: null,
    passed: null,
    gradedBy: null,
    gradedAt: null,
    createdAt: startedAt,
    updatedAt: startedAt,
    student: { id: "u1", firstName: "Amina", lastName: "Nkosi", preferredName: null, displayName: "Amina Nkosi", email: null },
  };
}

const v2StudentQuestions: StudentQuizQuestion[] = [
  {
    id: "q1",
    quizId: "qz1",
    questionType: "multiple_choice",
    prompt: "Which practice opens each morning?",
    optionsJson: ["Intercession", "Administration"],
    points: 2,
    sortOrder: 0,
    createdBy: null,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
  },
  {
    id: "q2",
    quizId: "qz1",
    questionType: "short_answer",
    prompt: "Describe scripture singing.",
    optionsJson: null,
    points: 5,
    sortOrder: 1,
    createdBy: null,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
  },
];

const v2MyProgress: MyProgressSummary = {
  summary: { totalCourses: 1, completedCourses: 0, totalLessons: 4, completedLessons: 2, overallCompletionPct: 50 },
  courses: [
    {
      programId: "p1",
      programName: "DTS",
      courseId: "c1",
      courseTitle: "Foundations",
      enrollmentId: "enr1",
      studentUserId: "u1",
      firstName: "Sipho",
      lastName: "Dlamini",
      preferredName: null,
      displayName: "Sipho Dlamini",
      email: null,
      enrollmentStatus: "active",
      viewerRole: "student",
      totalLessons: 4,
      completedLessons: 2,
      inProgressLessons: 1,
      notStartedLessons: 1,
      completionPct: 50,
      lastActivityAt: "2026-12-20T08:00:00Z",
    },
  ],
};

describe("PR #908 v2 review fixes", () => {
  it("M2: hides the manual file-attachment form and offers video + external link with a coming-next note", () => {
    const view = renderNode(
      <CourseBuilder slug="training" courseId="c1" initialModules={sampleModules} />
    );
    const attachBtn = Array.from(view.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Attachments (0)")
    );
    act(() => attachBtn?.click());
    expect(view.textContent).toContain("Video embed");
    expect(buttonsByText(view, "External link").length).toBe(1);
    expect(view.textContent).not.toContain("Storage file attachment");
    expect(view.querySelector('input[placeholder*="Storage path"]')).toBeNull();
    expect(view.textContent).toContain("Direct file uploads are coming next");
  });

  it("M3: staff screens cross-link Builder, Quizzes and Progress, and back link avoids the #898-only /lms route", () => {
    const view = renderNode(
      <CourseBuilder slug="training" courseId="c1" initialModules={sampleModules} />
    );
    const hrefs = Array.from(view.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/departments/training/lms/courses/c1/builder");
    expect(hrefs).toContain("/departments/training/lms/courses/c1/quizzes");
    expect(hrefs).toContain("/departments/training/lms/courses/c1/progress");
    // #898 has since merged, so the back link now returns to Classroom & LMS.
    expect(hrefs).toContain("/departments/training/lms");
  });

  it("M3: student quiz runner links to My progress, and My progress links to the student's published quiz", async () => {
    const runner = renderNode(
      <StudentQuizRunner
        enrollmentId="enr1"
        quizId="qz1"
        initialQuiz={{ ...v2Quiz, timeLimitMinutes: null }}
        initialQuestions={v2StudentQuestions}
        initialAttempts={[]}
        initialActiveAttempt={null}
      />
    );
    const runnerHrefs = Array.from(runner.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(runnerHrefs).toContain("/my-schools/enr1/progress");

    act(() => root?.unmount());
    host?.remove();

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/quizzes")) return jsonResponse({ courseId: "c1", quizzes: [v2Quiz] });
        return jsonResponse({ courseId: "c1", modules: sampleModules });
      })
    );
    const progress = renderNode(<StudentMyProgress enrollmentId="enr1" initialProgress={v2MyProgress} />);
    await flush();
    const progressHrefs = Array.from(progress.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(progressHrefs).toContain("/my-schools/enr1/quizzes/qz1");
  });

  it("S1: deleting a module needs a second confirming tap", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse({ deleted: true, id: "m1" }));
    vi.stubGlobal("fetch", fetchSpy);
    const view = renderNode(
      <CourseBuilder slug="training" courseId="c1" initialModules={sampleModules} />
    );
    const trash = view.querySelector<HTMLButtonElement>('button[aria-label="Delete Week 1 · Prayer Foundations"]');
    expect(trash).toBeTruthy();
    act(() => trash?.click());
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(buttonsByText(view, "Confirm delete").length).toBe(1);
    act(() => buttonsByText(view, "Cancel")[0]?.click());
    expect(buttonsByText(view, "Confirm delete").length).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();

    act(() => view.querySelector<HTMLButtonElement>('button[aria-label="Delete Week 1 · Prayer Foundations"]')?.click());
    act(() => buttonsByText(view, "Confirm delete")[0]?.click());
    await flush();
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/lms/modules/m1",
      expect.objectContaining({ method: "DELETE" })
    );
  });

  it("S2: My progress loads the first course's modules on mount without a double toggle", async () => {
    const fetchSpy = vi.fn(async (url: string) => {
      if (url.includes("/quizzes")) return jsonResponse({ courseId: "c1", quizzes: [] });
      return jsonResponse({ courseId: "c1", modules: sampleModules });
    });
    vi.stubGlobal("fetch", fetchSpy);
    const view = renderNode(<StudentMyProgress enrollmentId="enr1" initialProgress={v2MyProgress} />);
    await flush();
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/lms/courses/c1/modules",
      expect.objectContaining({ method: "GET" })
    );
    expect(view.textContent).toContain("Week 1 · Prayer Foundations");
    expect(view.textContent).not.toContain("Module details will appear here");
  });

  it("S3: maps the raw data-constraint message to plain English", async () => {
    const { formatFriendlyWaveBError } = await import("@/lib/schools/lms-wave-b-client");
    const err = formatFriendlyWaveBError(400, "invalid_request", "Request violated a data constraint.");
    expect(err.message).not.toContain("data constraint");
    expect(err.message).not.toContain("time limit");
    expect(err.message).toContain("Check what you entered");
  });

  it("S4: hidden answers label auto-graded questions Recorded, short answers Pending review, and humanize statuses", () => {
    const attempt = v2Attempt("submitted");
    const view = renderNode(
      <StudentQuizRunner
        enrollmentId="enr1"
        quizId="qz1"
        initialQuiz={v2Quiz}
        initialQuestions={v2StudentQuestions}
        initialAttempts={[attempt, { ...v2Attempt("graded"), id: "att0", attemptNo: 1 }]}
        initialAttemptDetail={{
          attempt,
          answers: [
            { id: "a1", attemptId: "att1", questionId: "q1", answerJson: "Intercession", isCorrect: null, pointsAwarded: null, feedback: null, gradedBy: null, gradedAt: null, createdAt: "", updatedAt: "" },
            { id: "a2", attemptId: "att1", questionId: "q2", answerJson: "It unites us.", isCorrect: null, pointsAwarded: null, feedback: null, gradedBy: null, gradedAt: null, createdAt: "", updatedAt: "" },
          ],
        }}
      />
    );
    const text = view.textContent ?? "";
    expect(text).toContain("Recorded");
    expect(text).toContain("Pending review");
    expect(text).toContain("Submitted");
    expect(text).toContain("Graded");
    expect(text).not.toContain("in_progress");
    expect(text).not.toMatch(/\bsubmitted\b/);
  });

  it("S5: staff grader lists a short-answer question the student left blank", () => {
    const staffQuestions: StaffQuizQuestion[] = v2StudentQuestions.map((q) => ({ ...q, answerKey: null }));
    const attempt = v2Attempt("submitted");
    const view = renderNode(
      <StaffQuizDetail
        slug="training"
        courseId="c1"
        quizId="qz1"
        initialQuiz={v2Quiz}
        initialQuestions={staffQuestions}
        initialAttempts={[attempt]}
        initialAttemptDetail={{
          attempt,
          answers: [
            { id: "a1", attemptId: "att1", questionId: "q1", answerJson: "Intercession", isCorrect: true, pointsAwarded: 2, feedback: null, gradedBy: null, gradedAt: null, createdAt: "", updatedAt: "" },
          ],
        }}
        initialTab="grading"
      />
    );
    expect(view.textContent).toContain("Describe scripture singing.");
    expect(view.textContent).toContain("No answer submitted (blank)");
    expect(view.textContent).toContain("Needs grading");
  });

  it("S6: no screen wrapper uses overflow-x-hidden", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const dir = path.resolve(__dirname);
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".tsx") && !n.endsWith(".test.tsx"))) {
      expect(fs.readFileSync(path.join(dir, f), "utf8"), f).not.toContain("overflow-x-hidden");
    }
  });
});

describe("PR #908 v3 timed quiz expiry (M1)", () => {
  const submitCalls = (spy: ReturnType<typeof vi.fn>) =>
    spy.mock.calls.filter((call) => String(call[0]).endsWith("/submit")).length;

  it("auto-submits inside the 15s pre-expiry buffer while now < deadline", async () => {
    const fetchSpy = vi.fn(async (url: string) => {
      if (url.endsWith("/submit")) {
        return jsonResponse({
          attempt: v2Attempt("submitted"),
          autoGrade: { attemptId: "att1", status: "submitted", scorePoints: 2, maxPoints: 7, percentage: 28, passed: false, autoGradedCount: 1, pendingManualCount: 1 },
          answers: [],
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchSpy);
    // 10-minute limit, started 9m52s ago -> ~8s remaining (inside the 15s buffer, before deadline)
    const attempt = v2Attempt("in_progress", new Date(Date.now() - (10 * 60_000 - 8_000)).toISOString());
    const view = renderNode(
      <StudentQuizRunner enrollmentId="enr1" quizId="qz1" initialQuiz={v2Quiz} initialQuestions={v2StudentQuestions} initialAttempts={[attempt]} initialActiveAttempt={attempt} />
    );
    await flush();
    expect(submitCalls(fetchSpy)).toBe(1);
    expect(view.textContent).toContain("submitted automatically");
    expect(view.textContent).not.toContain("Tap Submit quiz to try again");
  });

  it("does not auto-submit while more than 15s remain", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse({}));
    vi.stubGlobal("fetch", fetchSpy);
    const attempt = v2Attempt("in_progress", new Date(Date.now() - 60_000).toISOString());
    const view = renderNode(
      <StudentQuizRunner enrollmentId="enr1" quizId="qz1" initialQuiz={v2Quiz} initialQuestions={v2StudentQuestions} initialAttempts={[attempt]} initialActiveAttempt={attempt} />
    );
    await flush();
    expect(submitCalls(fetchSpy)).toBe(0);
    expect(view.textContent).toContain("Time remaining");
  });

  it("already-expired attempt on mount does not call /submit and shows instructor guidance", async () => {
    const fetchSpy = vi.fn(async () => jsonResponse({}));
    vi.stubGlobal("fetch", fetchSpy);
    const attempt = v2Attempt("in_progress", new Date(Date.now() - 11 * 60_000).toISOString());
    const view = renderNode(
      <StudentQuizRunner enrollmentId="enr1" quizId="qz1" initialQuiz={v2Quiz} initialQuestions={v2StudentQuestions} initialAttempts={[attempt]} initialActiveAttempt={attempt} />
    );
    await flush();
    await flush();
    expect(submitCalls(fetchSpy)).toBe(0);
    expect(view.textContent).toContain("The time limit for this quiz has passed");
    expect(view.textContent).toContain("contact your instructor");
    expect(view.textContent).not.toContain("Tap Submit quiz to try again");
    expect(view.querySelector("fieldset")?.disabled).toBe(true);
    expect(buttonsByText(view, "Submit quiz")[0]?.disabled).toBe(true);
  });

  it("a 400 on the buffered auto-submit that lands after the deadline shows instructor guidance, not retry copy", async () => {
    const realNow = Date.now;
    let offset = 0;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => realNow() + offset);
    try {
      const fetchSpy = vi.fn(async (url: string) => {
        if (url.endsWith("/submit")) {
          offset = 20_000; // the response arrives after the deadline
          return jsonResponse({ error: "invalid_request", message: "Request violated a data constraint." }, 400);
        }
        if (/\/attempts\/att1$/.test(url)) return jsonResponse({ attempt: v2Attempt("in_progress"), answers: [] });
        return jsonResponse({});
      });
      vi.stubGlobal("fetch", fetchSpy);
      const attempt = v2Attempt("in_progress", new Date(realNow() - (10 * 60_000 - 8_000)).toISOString());
      const view = renderNode(
        <StudentQuizRunner enrollmentId="enr1" quizId="qz1" initialQuiz={v2Quiz} initialQuestions={v2StudentQuestions} initialAttempts={[attempt]} initialActiveAttempt={attempt} />
      );
      await flush();
      await flush();
      expect(submitCalls(fetchSpy)).toBe(1);
      expect(view.textContent).toContain("The time limit for this quiz has passed");
      expect(view.textContent).toContain("contact your instructor");
      expect(view.textContent).not.toContain("Tap Submit quiz to try again");
      expect(view.textContent).not.toContain("data constraint");
      expect(buttonsByText(view, "Submit quiz")[0]?.disabled).toBe(true);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("a failed auto-submit before the deadline re-enables Submit quiz and offers a retry", async () => {
    const fetchSpy = vi.fn(async (url: string) => {
      if (url.endsWith("/submit")) return jsonResponse({ error: "server_error", message: "Something went wrong." }, 500);
      if (/\/attempts\/att1$/.test(url)) return jsonResponse({ attempt: v2Attempt("in_progress"), answers: [] });
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchSpy);
    const attempt = v2Attempt("in_progress", new Date(Date.now() - (10 * 60_000 - 8_000)).toISOString());
    const view = renderNode(
      <StudentQuizRunner enrollmentId="enr1" quizId="qz1" initialQuiz={v2Quiz} initialQuestions={v2StudentQuestions} initialAttempts={[attempt]} initialActiveAttempt={attempt} />
    );
    await flush();
    await flush();
    expect(submitCalls(fetchSpy)).toBe(1);
    expect(view.textContent).toContain("Tap Submit quiz before the timer reaches 0:00");
    expect(buttonsByText(view, "Submit quiz")[0]?.disabled).toBe(false);
  });
});

describe("PR #908 review nit 1: auto-submit lock survives the reset effect", () => {
  it("keeps timeExpired, the almost-up banner and the locked fieldset while the auto-submit is in flight", async () => {
    let release: ((value: unknown) => void) | null = null;
    const fetchSpy = vi.fn((url: string) => {
      if (String(url).endsWith("/submit")) {
        return new Promise((resolve) => {
          release = resolve;
        });
      }
      return Promise.resolve(jsonResponse({}));
    });
    vi.stubGlobal("fetch", fetchSpy);
    const attempt = v2Attempt("in_progress", new Date(Date.now() - (10 * 60_000 - 8_000)).toISOString());
    const props = {
      enrollmentId: "enr1",
      quizId: "qz1",
      initialQuiz: v2Quiz,
      initialQuestions: v2StudentQuestions,
      initialAttempts: [attempt],
      initialActiveAttempt: attempt,
    };
    const view = renderNode(<StudentQuizRunner {...props} />);
    await flush();
    expect(fetchSpy.mock.calls.filter((c) => String(c[0]).endsWith("/submit")).length).toBe(1);
    expect(view.textContent).toContain("Time is almost up");
    expect(view.querySelector("fieldset")?.disabled).toBe(true);

    // Re-render (and re-run effects) while the submit is still pending.
    act(() => {
      root?.render(<StudentQuizRunner {...props} programLabel="SOW · School of Worship" />);
    });
    await flush();
    expect(view.textContent).toContain("Time is almost up");
    expect(view.querySelector("fieldset")?.disabled).toBe(true);
    expect(fetchSpy.mock.calls.filter((c) => String(c[0]).endsWith("/submit")).length).toBe(1);

    await act(async () => {
      release?.(
        jsonResponse({
          attempt: v2Attempt("submitted"),
          autoGrade: { attemptId: "att1", status: "submitted", scorePoints: 2, maxPoints: 7, percentage: 28, passed: false, autoGradedCount: 1, pendingManualCount: 1 },
          answers: [],
        })
      );
    });
    await flush();
    expect(view.textContent).toContain("submitted automatically");
  });

  it("keeps the lock when the in-progress attempt loads client-side after mount", async () => {
    let release: ((value: unknown) => void) | null = null;
    const attempt = v2Attempt("in_progress", new Date(Date.now() - (10 * 60_000 - 8_000)).toISOString());
    const fetchSpy = vi.fn((url: string) => {
      const u = String(url);
      if (u.endsWith("/submit")) {
        return new Promise((resolve) => {
          release = resolve;
        });
      }
      if (/\/attempts\/att1$/.test(u)) return Promise.resolve(jsonResponse({ attempt, answers: [] }));
      if (/\/attempts$/.test(u)) return Promise.resolve(jsonResponse({ attempts: [attempt] }));
      return Promise.resolve(jsonResponse({ quiz: v2Quiz, questions: v2StudentQuestions }));
    });
    vi.stubGlobal("fetch", fetchSpy);
    const view = renderNode(<StudentQuizRunner enrollmentId="enr1" quizId="qz1" />);
    await flush();
    await flush();
    await flush();
    expect(fetchSpy.mock.calls.filter((c) => String(c[0]).endsWith("/submit")).length).toBe(1);
    expect(view.textContent).toContain("Time is almost up");
    expect(view.querySelector("fieldset")?.disabled).toBe(true);
    await act(async () => {
      release?.(jsonResponse({ error: "server_error", message: "Something went wrong." }, 500));
    });
  });
});
