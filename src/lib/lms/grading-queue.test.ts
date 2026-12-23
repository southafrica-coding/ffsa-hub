import { describe, expect, it } from "vitest";
import { buildGradingQueue, type GradingQueueInput } from "./grading-queue";

const NOW = new Date("2026-12-23T12:00:00.000Z");

const baseInput: GradingQueueInput = {
  programs: [
    { id: "p1", name: "DTS", code: "DTS26" },
    { id: "p2", name: "SBS", code: "SBS26" },
  ],
  courses: [
    { id: "c1", program_id: "p1", title: "Old Testament", published: true },
    { id: "c2", program_id: "p2", title: "Romans", published: true },
  ],
  assignments: [
    {
      id: "a1",
      course_id: "c1",
      title: "Genesis Essay",
      due_at: "2026-12-20T23:59:00.000Z",
      allow_late: true,
      max_points: 100,
      published: true,
    },
    {
      id: "a2",
      course_id: "c2",
      title: "Romans Outline",
      due_at: "2026-12-22T23:59:00.000Z",
      allow_late: true,
      max_points: 50,
      published: true,
    },
  ],
  enrollments: [
    { id: "e1", program_id: "p1", user_id: "u1", status: "enrolled", removed_at: null },
    { id: "e2", program_id: "p1", user_id: "u2", status: "enrolled", removed_at: null },
    { id: "e3", program_id: "p2", user_id: "u3", status: "enrolled", removed_at: null },
    { id: "e4", program_id: "p1", user_id: "u4", status: "dismissed", removed_at: null },
  ],
  users: [
    { id: "u1", first_name: "Ana", last_name: "Smith", email: "ana@example.com" },
    { id: "u2", first_name: "Ben", last_name: "Jones", email: "ben@example.com" },
    { id: "u3", first_name: "Cara", last_name: "Lee", email: "cara@example.com" },
    { id: "u4", first_name: "Dismissed", last_name: "User", email: "d@example.com" },
  ],
  submissions: [
    // e1: first attempt graded, second attempt resubmitted ungraded (waiting 96h -> overdue)
    {
      id: "s1",
      assignment_id: "a1",
      enrollment_id: "e1",
      attempt_no: 1,
      status: "submitted",
      submitted_at: "2026-12-18T12:00:00.000Z",
      is_late: false,
    },
    {
      id: "s2",
      assignment_id: "a1",
      enrollment_id: "e1",
      attempt_no: 2,
      status: "submitted",
      submitted_at: "2026-12-19T12:00:00.000Z",
      is_late: false,
    },
    // e2: attempt 1 graded but NOT released
    {
      id: "s3",
      assignment_id: "a1",
      enrollment_id: "e2",
      attempt_no: 1,
      status: "submitted",
      submitted_at: "2026-12-21T12:00:00.000Z",
      is_late: true,
    },
    // e3: attempt 1 ungraded, submitted 12h ago
    {
      id: "s4",
      assignment_id: "a2",
      enrollment_id: "e3",
      attempt_no: 1,
      status: "submitted",
      submitted_at: "2026-12-23T00:00:00.000Z",
      is_late: true,
    },
    // e4: dismissed student (must be excluded)
    {
      id: "s5",
      assignment_id: "a1",
      enrollment_id: "e4",
      attempt_no: 1,
      status: "submitted",
      submitted_at: "2026-12-18T00:00:00.000Z",
      is_late: false,
    },
  ],
  grades: [
    {
      id: "g1",
      submission_id: "s1",
      points: 65,
      graded_at: "2026-12-18T18:00:00.000Z",
      released_at: "2026-12-18T19:00:00.000Z",
    },
    {
      id: "g3",
      submission_id: "s3",
      points: 88,
      graded_at: "2026-12-22T12:00:00.000Z",
      released_at: null,
    },
  ],
};

describe("buildGradingQueue", () => {
  it("returns ungraded + resubmitted items in FIFO order with previousGrade and wait metadata", () => {
    const res = buildGradingQueue(baseInput, { scope: "all", now: NOW });
    expect(res.items.map((i) => i.submissionId)).toEqual(["s2", "s4"]);
    expect(res.summary).toEqual({
      total: 2,
      needsGrading: 1,
      resubmitted: 1,
      gradedUnreleased: 0,
      overdueToGrade: 1,
      lateSubmissions: 1,
    });

    const resub = res.items[0];
    expect(resub.queueStatus).toBe("resubmitted");
    expect(resub.isResubmission).toBe(true);
    expect(resub.totalAttempts).toBe(2);
    expect(resub.waitHours).toBe(96);
    expect(resub.isOverdueToGrade).toBe(true);
    expect(resub.previousGrade).toEqual({
      attemptNo: 1,
      points: 65,
      gradedAt: "2026-12-18T18:00:00.000Z",
      releasedAt: "2026-12-18T19:00:00.000Z",
    });

    const fresh = res.items[1];
    expect(fresh.queueStatus).toBe("needs_grading");
    expect(fresh.waitHours).toBe(12);
    expect(fresh.isOverdueToGrade).toBe(false);
    expect(fresh.isLate).toBe(true);
  });

  it("includes graded_unreleased when status = 'all_pending' or 'graded_unreleased'", () => {
    const res = buildGradingQueue(baseInput, {
      scope: "all",
      status: "graded_unreleased",
      now: NOW,
    });
    expect(res.items.map((i) => i.submissionId)).toEqual(["s3"]);
    expect(res.items[0].currentGrade?.points).toBe(88);
    expect(res.summary.gradedUnreleased).toBe(1);
  });

  it("enforces program-scoped grader access and filters by programId/courseId", () => {
    const scoped = buildGradingQueue(baseInput, {
      scope: ["p2"],
      status: "all_pending",
      now: NOW,
    });
    expect(scoped.items.map((i) => i.submissionId)).toEqual(["s4"]);
    expect(scoped.scope).toEqual({ mode: "programs", programIds: ["p2"] });

    const byCourse = buildGradingQueue(baseInput, {
      scope: "all",
      courseId: "c1",
      status: "all_pending",
      now: NOW,
    });
    expect(byCourse.items.map((i) => i.submissionId)).toEqual(["s2", "s3"]);
  });
});
