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
