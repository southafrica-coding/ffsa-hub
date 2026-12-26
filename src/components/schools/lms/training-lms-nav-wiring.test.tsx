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

import { TrainingLmsHome } from "./training-lms-home";
import { TrainingLmsHeader } from "./training-lms-nav";
import { CourseWaveBHeader, StudentWaveBNav } from "../lms-wave-b/wave-b-shell";
import type { TrainingLmsOverview } from "@/app/(admin)/departments/[slug]/lms/_lib/load-training-lms";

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

function hrefsOf(view: HTMLElement) {
  return Array.from(view.querySelectorAll("a")).map((a) => a.getAttribute("href"));
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  host = null;
  root = null;
  vi.restoreAllMocks();
});

const overview: TrainingLmsOverview = {
  schools: [
    {
      programId: "prog-1",
      programName: "School of Worship",
      programCode: "SOW",
      status: "active",
      courseCount: 2,
      courses: [
        { id: "c1", title: "Foundations of Prayer", published: true },
        { id: "c2", title: "Prophetic Worship", published: false },
      ],
      assignmentCount: 3,
      studentCount: 12,
      needsGradingCount: 2,
      heldDraftCount: 0,
      lateCount: 1,
      missingCount: 0,
    },
    {
      programId: "prog-2",
      programName: "School of Ministry",
      programCode: "SOM",
      status: "active",
      courseCount: 0,
      courses: [],
      assignmentCount: 0,
      studentCount: 0,
      needsGradingCount: 0,
      heldDraftCount: 0,
      lateCount: 0,
      missingCount: 0,
    },
  ],
  queue: [],
  totals: { activeSchools: 2, needsGrading: 2, heldDrafts: 0, late: 1, missing: 0, assignments: 3 },
  loadError: null,
};

describe("Training LMS Wave A <-> Wave B navigation (staff)", () => {
  it("Classrooms home links each course to its builder, quizzes and student progress", () => {
    const view = renderNode(<TrainingLmsHome slug="training" overview={overview} />);
    const hrefs = hrefsOf(view);
    expect(hrefs).toContain("/departments/training/lms/courses/c1/builder");
    expect(hrefs).toContain("/departments/training/lms/courses/c1/quizzes");
    expect(hrefs).toContain("/departments/training/lms/courses/c1/progress");
    expect(hrefs).toContain("/departments/training/lms/courses/c2/builder");
    expect(hrefs).toContain("/departments/training/lms/courses/c2/quizzes");
    expect(hrefs).toContain("/departments/training/lms/courses/c2/progress");
    // Wave A links stay in place.
    expect(hrefs).toContain("/departments/training/lms/grading?program=prog-1");
    expect(hrefs).toContain("/departments/training/lms/gradebook/prog-1");
    expect(view.textContent).toContain("Foundations of Prayer");
    expect(view.textContent).toContain("Draft");
    expect(view.textContent).toContain("No courses yet.");
    // Plain labels, >= 44px targets.
    const builder = view.querySelector('a[href="/departments/training/lms/courses/c1/builder"]');
    expect(builder?.textContent).toBe("Modules & lessons");
    expect(builder?.className).toContain("min-h-11");
  });

  it("Wave A header keeps Classrooms, Needs grading and Gradebook tabs", () => {
    const view = renderNode(
      <TrainingLmsHeader slug="training" active="grading" context="Training" title="Needs grading" />
    );
    const hrefs = hrefsOf(view);
    expect(hrefs).toContain("/departments/training/lms");
    expect(hrefs).toContain("/departments/training/lms/grading");
    expect(hrefs).toContain("/departments/training/lms/gradebook");
    // Staff header never links to student portal pages.
    expect(hrefs.some((h) => h?.startsWith("/my-schools/"))).toBe(false);
  });

  it.each(["builder", "quizzes", "progress"] as const)(
    "Wave B %s header links back to Classrooms, Needs grading and Gradebook",
    (active) => {
      const view = renderNode(
        <CourseWaveBHeader slug="training" courseId="c1" active={active} title="Foundations" context="Training" />
      );
      const hrefs = hrefsOf(view);
      expect(hrefs).toContain("/departments/training/lms");
      expect(hrefs).toContain("/departments/training/lms/grading");
      expect(hrefs).toContain("/departments/training/lms/gradebook");
      expect(hrefs).toContain("/departments/training/lms/courses/c1/builder");
      expect(hrefs).toContain("/departments/training/lms/courses/c1/quizzes");
      expect(hrefs).toContain("/departments/training/lms/courses/c1/progress");
      expect(hrefs.some((h) => h?.startsWith("/my-schools/"))).toBe(false);
      const sections = view.querySelector('nav[aria-label="Training Classroom sections"]');
      expect(sections).not.toBeNull();
      for (const a of Array.from(sections?.querySelectorAll("a") ?? [])) {
        expect(a.className).toContain("min-h-11");
      }
    }
  );
});

describe("Training LMS Wave A <-> Wave B navigation (student)", () => {
  it.each(["classroom", "grades", "progress"] as const)(
    "%s screen links to Classroom, My grades and My progress",
    (active) => {
      const view = renderNode(<StudentWaveBNav enrollmentId="enr1" active={active} />);
      const hrefs = hrefsOf(view);
      expect(hrefs).toEqual([
        "/my-schools/enr1",
        "/my-schools/enr1/grades",
        "/my-schools/enr1/progress",
        "/my-schools/enr1/quizzes",
      ]);
      const current = view.querySelector('a[aria-current="page"]');
      const expected = { classroom: "/my-schools/enr1", grades: "/my-schools/enr1/grades", progress: "/my-schools/enr1/progress" }[active];
      expect(current?.getAttribute("href")).toBe(expected);
      // Students never see staff Training LMS destinations.
      expect(hrefs.some((h) => h?.startsWith("/departments/"))).toBe(false);
      for (const a of Array.from(view.querySelectorAll("a"))) {
        expect(a.className).toContain("min-h-11");
      }
    }
  );

  it("quiz runner nav links to Classroom, My grades, My progress and the Quizzes list", () => {
    const view = renderNode(<StudentWaveBNav enrollmentId="enr1" active="quiz" quizId="qz1" />);
    expect(hrefsOf(view)).toEqual([
      "/my-schools/enr1",
      "/my-schools/enr1/grades",
      "/my-schools/enr1/progress",
      "/my-schools/enr1/quizzes",
    ]);
    expect(view.querySelector('a[aria-current="page"]')?.textContent).toBe("Quizzes");
  });

  it("Quizzes tab is shown on every student screen and links to the encoded Quizzes list", () => {
    const view = renderNode(<StudentWaveBNav enrollmentId="enr 1" active="progress" />);
    expect(hrefsOf(view)).toContain("/my-schools/enr%201/quizzes");
  });
});
