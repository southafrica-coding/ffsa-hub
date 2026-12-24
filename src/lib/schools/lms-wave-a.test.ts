import { describe, expect, it } from "vitest";
import {
  buildGradebook,
  buildStudentGradesSummary,
  filterGradebookRows,
  filterGradingQueue,
  flattenCourseLessons,
  friendlyLmsError,
  getLessonNavigation,
  getQueueNavigation,
  sortGradingQueue,
  type GradebookAssignment,
  type GradebookCell,
  type GradingQueueItem,
} from "./lms-wave-a";
import type { LmsCourseTree } from "./lms-content";
import type { StudentAssignmentItem } from "./lms-assignments";

function makeQueueItem(overrides: Partial<GradingQueueItem> = {}): GradingQueueItem {
  return {
    programId: "prog-1",
    programName: "School of Worship",
    programCode: "SOW",
    assignmentId: "asg-1",
    assignmentTitle: "Psalm 23 Reflection",
    maxPoints: 20,
    dueAt: "2026-12-20T18:00:00Z",
    enrollmentId: "enr-1",
    studentName: "Amina Nkosi",
    submissionId: "sub-1",
    attemptNo: 1,
    submittedAt: "2026-12-19T10:00:00Z",
    isLate: false,
    hasPriorGrade: false,
    queueStatus: "needs_grading",
    draftPoints: null,
    ...overrides,
  };
}

describe("lms-wave-a", () => {
  describe("friendlyLmsError", () => {
    it("maps known codes, preserves points validation messages, and hides raw server errors", () => {
      expect(friendlyLmsError("grade_changed")).toContain("Someone else updated");
      expect(friendlyLmsError("own_work")).toContain("cannot grade your own");
      expect(friendlyLmsError(403)).toContain("do not have access");
      expect(friendlyLmsError(503)).toContain("temporarily unavailable");
      // S4: preserve safe points validation messages
      expect(friendlyLmsError(400, "Points cannot be more than 20")).toBe(
        "Points cannot be more than 20"
      );
      expect(friendlyLmsError("Points cannot be negative")).toBe("Points cannot be negative");
      expect(friendlyLmsError("Points must be a number")).toBe("Points must be a number");
      // Never leak raw database / stack errors
      expect(friendlyLmsError("postgres: relation xyz does not exist")).toBe(
        "Something went wrong. Please try again."
      );
    });
  });

  describe("grading queue ordering, filtering, and navigation", () => {
    it("prioritizes resubmitted, then ungraded oldest-first, then draft grades", () => {
      const items = [
        makeQueueItem({ submissionId: "s-draft", queueStatus: "draft_grade", submittedAt: "2026-12-18T08:00:00Z" }),
        makeQueueItem({ submissionId: "s-new", queueStatus: "needs_grading", submittedAt: "2026-12-20T09:00:00Z" }),
        makeQueueItem({ submissionId: "s-old", queueStatus: "needs_grading", submittedAt: "2026-12-19T09:00:00Z" }),
        makeQueueItem({ submissionId: "s-resub", queueStatus: "resubmitted", submittedAt: "2026-12-21T09:00:00Z" }),
      ];
      const sorted = sortGradingQueue(items);
      expect(sorted.map((i) => i.submissionId)).toEqual(["s-resub", "s-old", "s-new", "s-draft"]);
    });

    it("filters by program, status, and search query", () => {
      const items = [
        makeQueueItem({ submissionId: "1", programId: "p1", studentName: "Liam Botha", isLate: true }),
        makeQueueItem({ submissionId: "2", programId: "p2", studentName: "Thabo Mokoena", queueStatus: "resubmitted" }),
      ];
      expect(filterGradingQueue(items, { programId: "p2" }).map((i) => i.submissionId)).toEqual(["2"]);
      expect(filterGradingQueue(items, { filter: "late" }).map((i) => i.submissionId)).toEqual(["1"]);
      expect(filterGradingQueue(items, { filter: "resubmitted" }).map((i) => i.submissionId)).toEqual(["2"]);
      expect(filterGradingQueue(items, { search: "thabo" }).map((i) => i.submissionId)).toEqual(["2"]);
    });

    it("computes previous and next student navigation accurately", () => {
      const items = [
        makeQueueItem({ submissionId: "a" }),
        makeQueueItem({ submissionId: "b" }),
        makeQueueItem({ submissionId: "c" }),
      ];
      const first = getQueueNavigation(items, "a");
      expect(first.index).toBe(0);
      expect(first.hasPrev).toBe(false);
      expect(first.next?.submissionId).toBe("b");

      const mid = getQueueNavigation(items, "b");
      expect(mid.prev?.submissionId).toBe("a");
      expect(mid.next?.submissionId).toBe("c");

      const last = getQueueNavigation(items, "c");
      expect(last.hasNext).toBe(false);
      expect(last.prev?.submissionId).toBe("b");
    });
  });

  describe("gradebook aggregation and filtering (S5 & S7)", () => {
    const now = new Date("2026-12-23T12:00:00Z");
    const assignments: GradebookAssignment[] = [
      { id: "a1", title: "Week 1 Essay", maxPoints: 20, dueAt: "2026-12-18T18:00:00Z", courseTitle: "Foundations" },
      { id: "a2", title: "Week 2 Audio", maxPoints: 30, dueAt: "2026-12-20T18:00:00Z", courseTitle: "Foundations" },
      { id: "a3", title: "Future Reflection", maxPoints: 10, dueAt: "2026-12-30T18:00:00Z", courseTitle: "Foundations" },
    ];
    const students = [
      { enrollmentId: "e2", name: "Zanele Dlamini" },
      { enrollmentId: "e1", name: "Caleb van Wyk" },
    ];
    const cells: GradebookCell[] = [
      { assignmentId: "a1", enrollmentId: "e1", status: "released", points: 18, releasedAt: "2026-12-20T00:00:00Z", attemptNo: 1, isLate: false, submissionId: "s1" },
      { assignmentId: "a2", enrollmentId: "e1", status: "late", points: null, releasedAt: null, attemptNo: 1, isLate: true, submissionId: "s2" },
      { assignmentId: "a1", enrollmentId: "e2", status: "graded", points: 15, releasedAt: null, attemptNo: 1, isLate: false, submissionId: "s3" },
    ];

    it("does not count future not-yet-due assignments as missing and tracks held drafts separately", () => {
      const { rows, summary } = buildGradebook(students, assignments, cells, now);
      expect(rows.map((r) => r.studentName)).toEqual(["Caleb van Wyk", "Zanele Dlamini"]);

      // Caleb: a1 released, a2 late (needs grading), a3 not due yet (not missing!)
      expect(rows[0].earnedPoints).toBe(18);
      expect(rows[0].possiblePoints).toBe(20);
      expect(rows[0].percent).toBe(90);
      expect(rows[0].needsGradingCount).toBe(1);
      expect(rows[0].lateCount).toBe(1);
      expect(rows[0].missingCount).toBe(0);
      expect(rows[0].cells["a3"].status).toBe("not_due");

      // Zanele: a1 held draft, a2 past due (missing), a3 future (not_due)
      expect(rows[1].percent).toBe(75);
      expect(rows[1].missingCount).toBe(1);
      expect(rows[1].heldDraftCount).toBe(1);
      expect(rows[1].needsGradingCount).toBe(0);
      expect(rows[1].cells["a3"].status).toBe("not_due");

      expect(summary.averagePercent).toBe(82.5);
      expect(summary.totalMissing).toBe(1);
      expect(summary.totalLate).toBe(1);
      expect(summary.totalNeedsGrading).toBe(1);
      expect(summary.totalHeldDrafts).toBe(1);
    });

    it("filters gradebook rows by status and search", () => {
      const { rows } = buildGradebook(students, assignments, cells, now);
      expect(filterGradebookRows(rows, { filter: "missing" }).map((r) => r.enrollmentId)).toEqual(["e2"]);
      expect(filterGradebookRows(rows, { filter: "late" }).map((r) => r.enrollmentId)).toEqual(["e1"]);
      expect(filterGradebookRows(rows, { search: "caleb" }).map((r) => r.enrollmentId)).toEqual(["e1"]);
    });
  });

  describe("student My Grades summary", () => {
    it("tallies only released grades into earned/possible points and categorizes remaining items", () => {
      const items: StudentAssignmentItem[] = [
        {
          assignment: {
            id: "a1", course_id: "c1", lesson_id: "l1", title: "Reflection 1",
            instructions: null, due_at: null, allow_late: true, submission_types: ["text"],
            max_points: 20,
          },
          bucket: "graded",
          attempts: 1,
          current: { attempt_no: 1, submitted_at: "2026-12-19T10:00:00Z", is_late: false },
          grade: { points: 17, feedback: "Strong work!", released_at: "2026-12-20T11:00:00Z" },
          has_draft: false,
          overdue: false,
          closed: false,
        },
        {
          assignment: {
            id: "a2", course_id: "c1", lesson_id: null, title: "Reflection 2",
            instructions: null, due_at: null, allow_late: true, submission_types: ["text"],
            max_points: 30,
          },
          bucket: "submitted",
          attempts: 1,
          current: { attempt_no: 1, submitted_at: "2026-12-21T10:00:00Z", is_late: false },
          grade: null,
          has_draft: false,
          overdue: false,
          closed: false,
        },
      ];

      const summary = buildStudentGradesSummary(items);
      expect(summary.earnedPoints).toBe(17);
      expect(summary.possiblePoints).toBe(20);
      expect(summary.percent).toBe(85);
      expect(summary.gradedCount).toBe(1);
      expect(summary.submittedCount).toBe(1);
      expect(summary.todoCount).toBe(0);
      expect(summary.rows[0].feedback).toBe("Strong work!");
    });
  });

  describe("Canvas-style lesson traversal and inline assignment linking", () => {
    const courses: LmsCourseTree[] = [
      {
        id: "c1", program_id: "p1", title: "Worship Foundations", description: null,
        sort_order: 0, published: true, created_by: null, created_at: "", updated_at: "",
        modules: [
          {
            id: "m1", course_id: "c1", title: "Module 1: Heart of Worship", sort_order: 0, published: true, created_at: "", updated_at: "",
            lessons: [
              { id: "l1", module_id: "m1", title: "Lesson 1.1", content_type: "rich_text", body: "Hello", link_url: null, sort_order: 0, published: true, created_at: "", updated_at: "" },
              { id: "l2", module_id: "m1", title: "Lesson 1.2", content_type: "link", body: null, link_url: "https://example.com", sort_order: 1, published: true, created_at: "", updated_at: "" },
            ],
          },
          {
            id: "m2", course_id: "c1", title: "Module 2: Leading Together", sort_order: 1, published: true, created_at: "", updated_at: "",
            lessons: [
              { id: "l3", module_id: "m2", title: "Lesson 2.1", content_type: "rich_text", body: "Team", link_url: null, sort_order: 0, published: true, created_at: "", updated_at: "" },
            ],
          },
        ],
      },
    ];

    it("flattens lessons across modules, links assignments by lesson_id, and supports prev/next", () => {
      const linked: StudentAssignmentItem = {
        assignment: {
          id: "a1", course_id: "c1", lesson_id: "l2", title: "Watch & Respond",
          instructions: null, due_at: null, allow_late: true, submission_types: ["text"],
          max_points: 10,
        },
        bucket: "todo", attempts: 0, current: null, grade: null, has_draft: false, overdue: false, closed: false,
      };
      const unlinked: StudentAssignmentItem = {
        assignment: {
          id: "a2", course_id: "c1", lesson_id: null, title: "Final Essay",
          instructions: null, due_at: null, allow_late: true, submission_types: ["file"],
          max_points: 50,
        },
        bucket: "todo", attempts: 0, current: null, grade: null, has_draft: false, overdue: false, closed: false,
      };

      const { lessons, unlinkedAssignments } = flattenCourseLessons(courses, [linked, unlinked]);
      expect(lessons).toHaveLength(3);
      expect(lessons[1].linkedAssignments.map((a) => a.assignment.id)).toEqual(["a1"]);
      expect(unlinkedAssignments.map((a) => a.assignment.id)).toEqual(["a2"]);

      const nav = getLessonNavigation(lessons, "l2");
      expect(nav.prev?.lesson.id).toBe("l1");
      expect(nav.next?.lesson.id).toBe("l3");
      expect(nav.index).toBe(1);
      expect(nav.total).toBe(3);
    });
  });
});
