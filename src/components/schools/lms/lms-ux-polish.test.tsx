/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/dashboard" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock("next/image", () => ({ default: (props: { alt?: string }) => <span role="img" aria-label={props.alt ?? ""} /> }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));
vi.mock("@/components/missio/org-switcher-mount", () => ({ OrgSwitcherMount: () => null }));

import { AdminSidebar } from "@/components/admin-sidebar";
import { isLmsRoute } from "@/components/admin-sidebar";
import { StudentWaveBNav } from "../lms-wave-b/wave-b-shell";
import { StudentQuizzesList } from "../lms-wave-b/student-quizzes-list";
import { StaffQuizDetail } from "../lms-wave-b/staff-quiz-detail";
import { NeedsGradingInbox } from "./needs-grading-inbox";
import { CanvasLessonReader } from "./canvas-lesson-reader";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
function render(node: ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root?.render(node));
  return host;
}
async function flush() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
}
function unmount() {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
}
afterEach(() => {
  unmount();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const src = (rel: string) => readFileSync(path.resolve(__dirname, rel), "utf8");

describe("Attempts & grading sticky student list", () => {
  it("student list is sticky and scrolls on its own on desktop only", () => {
    const file = src("../lms-wave-b/staff-quiz-detail.tsx");
    const at = file.indexOf('data-testid="attempts-student-list"');
    expect(at).toBeGreaterThan(-1);
    const block = file.slice(at - 400, at);
    for (const cls of ["lg:sticky", "lg:top-4", "lg:max-h-[calc(100vh-2rem)]", "lg:overflow-y-auto", "lg:self-start"]) {
      expect(block).toContain(cls);
    }
    expect(block).not.toMatch(/(^|\s)sticky(\s|")/);
  });
});

describe("Student Quizzes tab", () => {
  it.each(["classroom", "grades", "progress", "quiz"] as const)("shows Quizzes on the %s screen", (active) => {
    const view = render(<StudentWaveBNav enrollmentId="enr1" active={active} />);
    const tab = Array.from(view.querySelectorAll("a")).find((a) => a.textContent === "Quizzes");
    expect(tab?.getAttribute("href")).toBe("/my-schools/enr1/quizzes");
  });

  it("Quizzes list page renders quizzes grouped by course with the Quizzes tab active", () => {
    const view = render(
      <StudentQuizzesList
        enrollmentId="enr1"
        initialCourses={[
          {
            courseId: "c1",
            courseTitle: "Foundations",
            quizzes: [
              {
                id: "qz1", courseId: "c1", moduleId: null, lessonId: null, title: "Week 1 Check-in", instructions: null,
                status: "published", timeLimitMinutes: 10, maxAttempts: 2, passingScorePct: 70, shuffleQuestions: false,
                showAnswersAfterSubmit: false, dueAt: null, createdBy: null, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
              },
            ],
          },
        ]}
      />
    );
    expect(view.textContent).toContain("Week 1 Check-in");
    expect(view.querySelector('a[href="/my-schools/enr1/quizzes/qz1"]')).not.toBeNull();
    expect(view.querySelector('a[aria-current="page"]')?.getAttribute("href")).toBe("/my-schools/enr1/quizzes");
  });
});

describe("StudentWaveBNav placement on the Classroom page", () => {
  it("renders above the masthead and GPA strip", () => {
    const page = src("../../../app/(portal)/my-schools/[enrollmentId]/page.tsx");
    const navAt = page.indexOf("<StudentWaveBNav");
    expect(navAt).toBeGreaterThan(-1);
    const mainMasthead = page.indexOf("<Masthead", page.indexOf('  return (\n    <div className="ffsa-screen">'));
    expect(mainMasthead).toBeGreaterThan(-1);
    expect(navAt).toBeLessThan(mainMasthead);
    expect(navAt).toBeLessThan(page.indexOf("<KpiStrip"));
    expect(page.indexOf("<StudentWaveBNav", navAt + 1)).toBe(-1);
  });
});

describe("Needs grading badge updates after grading", () => {
  it("quiz Attempts & grading drops the Needs grading count as soon as a grade is finalized", async () => {
    const T = "2026-12-01T00:00:00Z";
    const quiz = {
      id: "qz1", courseId: "c1", moduleId: null, lessonId: null, title: "Week 1", instructions: null, status: "published",
      timeLimitMinutes: null, maxAttempts: null, passingScorePct: null, shuffleQuestions: false, showAnswersAfterSubmit: false,
      dueAt: null, createdBy: null, createdAt: T, updatedAt: T,
    };
    const attempt = {
      id: "att1", quizId: "qz1", enrollmentId: "e1", studentUserId: "u1", attemptNo: 1, status: "submitted",
      startedAt: T, submittedAt: T, scorePoints: null, maxPoints: 5, percentage: null, passed: null, gradedBy: null,
      gradedAt: null, createdAt: T, updatedAt: T,
      student: { id: "u1", firstName: "Amina", lastName: "Nkosi", preferredName: null, displayName: "Amina Nkosi", email: null },
    };
    const question = {
      id: "q1", quizId: "qz1", questionType: "short_answer", prompt: "Describe prayer.", optionsJson: null, answerKey: null,
      points: 5, sortOrder: 0, createdBy: null, createdAt: T, updatedAt: T,
    };
    const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/grade") && init?.method && init.method !== "GET") {
        // Response still reports the old status: the UI must still reflect the finalized grade.
        return json({ attempt: { ...attempt }, answers: [] });
      }
      if (/\/attempts\/att1$/.test(u)) {
        return json({ attempt, answers: [{ id: "a1", attemptId: "att1", questionId: "q1", answerJson: "Talking with God", isCorrect: null, pointsAwarded: null, feedback: null }] });
      }
      return json({});
    });
    vi.stubGlobal("fetch", fetchSpy);
    const view = render(
      <StaffQuizDetail
        slug="training"
        courseId="c1"
        quizId="qz1"
        initialQuiz={quiz as never}
        initialQuestions={[question] as never}
        initialAttempts={[attempt] as never}
      />
    );
    await flush();
    const gradingTab = Array.from(view.querySelectorAll("button")).find((b) => b.textContent?.includes("Attempts & grading"));
    expect(gradingTab).toBeDefined();
    act(() => gradingTab!.click());
    await flush();
    const kpi = () => {
      const labels = Array.from(view.querySelectorAll("*")).filter((el) => el.children.length === 0 && el.textContent?.trim() === "Needs grading");
      return labels.map((l) => l.parentElement?.textContent ?? "").join(" | ");
    };
    const before = kpi();
    const student = Array.from(view.querySelectorAll("button")).find((b) => b.textContent?.includes("Amina Nkosi"));
    expect(student).toBeDefined();
    act(() => student!.click());
    await flush();
    const save = Array.from(view.querySelectorAll("button")).find((b) => b.textContent?.includes("finalize grade"));
    expect(save).toBeDefined();
    await act(async () => {
      save!.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(fetchSpy.mock.calls.some((c) => String(c[0]).includes("/grade"))).toBe(true);
    expect(before).toMatch(/1/);
    expect(kpi()).toMatch(/0/);
    expect(kpi()).not.toMatch(/1/);
  });

  it("grading inbox follows refreshed server queue data", () => {
    const file = src("./needs-grading-inbox.tsx");
    expect(file).toContain("setQueue(initialQueue);\n  }, [initialQueue]);");
    expect(NeedsGradingInbox).toBeTypeOf("function");
  });
});

describe("Copy store link on LMS pages", () => {
  it("detects staff and student LMS routes only", () => {
    expect(isLmsRoute("/departments/training/lms")).toBe(true);
    expect(isLmsRoute("/departments/training/lms/grading")).toBe(true);
    expect(isLmsRoute("/departments/training/lms/courses/c1/quizzes/q1")).toBe(true);
    expect(isLmsRoute("/my-schools/enr1")).toBe(true);
    expect(isLmsRoute("/my-schools/enr1/progress")).toBe(true);
    expect(isLmsRoute("/departments/training")).toBe(false);
    expect(isLmsRoute("/departments/training/lmsx")).toBe(false);
    expect(isLmsRoute("/store")).toBe(false);
    expect(isLmsRoute("/dashboard")).toBe(false);
  });

  it("omits Copy store link on LMS pages but keeps it elsewhere, and keeps the Store link", () => {
    nav.pathname = "/departments/training/lms/grading";
    let el = render(<AdminSidebar userRoles={["staff"]} initials="AB" />);
    expect(el.querySelectorAll("[data-store-copy]")).toHaveLength(0);
    expect(el.textContent).not.toContain("Copy store link");
    expect(el.querySelector('a[href="/store"]')).not.toBeNull();
    unmount();

    nav.pathname = "/dashboard";
    el = render(<AdminSidebar userRoles={["staff"]} initials="AB" />);
    expect(el.querySelectorAll("[data-store-copy]")).toHaveLength(1);
    unmount();

    nav.pathname = "/store";
    el = render(<AdminSidebar userRoles={["staff"]} initials="AB" />);
    expect(el.querySelectorAll("[data-store-copy]")).toHaveLength(1);
  });
});

describe("Short lesson spacing", () => {
  it("does not stretch the lesson page to the viewport or push the Next lesson bar down", () => {
    const lesson = { id: "l1", module_id: "m1", title: "Short", content_type: "rich_text", body: "<p>Hi</p>", link_url: null, sort_order: 0, published: true, created_at: "", updated_at: "" };
    const next = { ...lesson, id: "l2", title: "Next" };
    const view = render(
      <CanvasLessonReader
        enrollmentId="enr1"
        programName="School"
        programCode="SOW"
        nav={{
          current: { lesson, moduleTitle: "Week 1", courseTitle: "Foundations", linkedAssignments: [] },
          prev: null,
          next: { lesson: next, moduleTitle: "Week 1", courseTitle: "Foundations", linkedAssignments: [] },
          index: 0,
          total: 2,
        } as never}
      />
    );
    const wrapper = view.firstElementChild!;
    expect(wrapper.className).not.toContain("min-h-screen");
    const bar = view.querySelector('nav[aria-label="Lesson navigation"]')!;
    expect(bar.className).not.toContain("mt-auto");
    expect(bar.className).toContain("sticky");
    expect(bar.textContent).toContain("Next lesson");
  });
});

describe("Download Transcript tap target", () => {
  it("gives the classroom transcript button a 44px minimum height", () => {
    const src = readFileSync(path.resolve(__dirname, "../../../app/(portal)/my-schools/[enrollmentId]/transcript-button.tsx"), "utf8");
    expect(src).toContain("min-h-11");
  });
});
