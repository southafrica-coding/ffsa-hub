import { describe, expect, it } from "vitest";
import { buildCourseGradebook, buildStudentMyGrades } from "./gradebook";

const NOW = new Date("2026-12-23T12:00:00.000Z");

describe("buildCourseGradebook", () => {
  it("computes per-student, per-assignment, and course-level gradebook metrics", () => {
    const gb = buildCourseGradebook(
      {
        course: { id: "c1", program_id: "p1", title: "Hermeneutics", description: null, published: true },
        program: { id: "p1", name: "SBS", code: "SBS26" },
        assignments: [
          {
            id: "a1",
            course_id: "c1",
            title: "Essay 1",
            due_at: "2026-12-10T23:59:00.000Z",
            allow_late: true,
            max_points: 100,
            published: true,
          },
          {
            id: "a2",
            course_id: "c1",
            title: "Essay 2",
            due_at: "2026-12-28T23:59:00.000Z",
            allow_late: true,
            max_points: 50,
            published: true,
          },
        ],
        enrollments: [
          { id: "e1", program_id: "p1", user_id: "u1", status: "enrolled", removed_at: null },
          { id: "e2", program_id: "p1", user_id: "u2", status: "enrolled", removed_at: null },
        ],
        users: [
          { id: "u1", first_name: "Alice", last_name: "A", email: "a@example.com" },
          { id: "u2", first_name: "Bob", last_name: "B", email: "b@example.com" },
        ],
        submissions: [
          // Alice: a1 released (80/100), a2 resubmitted ungraded
          {
            id: "s1",
            assignment_id: "a1",
            enrollment_id: "e1",
            attempt_no: 1,
            status: "submitted",
            submitted_at: "2026-12-09T10:00:00.000Z",
            is_late: false,
          },
          {
            id: "s2",
            assignment_id: "a2",
            enrollment_id: "e1",
            attempt_no: 1,
            status: "submitted",
            submitted_at: "2026-12-20T10:00:00.000Z",
            is_late: false,
          },
          {
            id: "s3",
            assignment_id: "a2",
            enrollment_id: "e1",
            attempt_no: 2,
            status: "submitted",
            submitted_at: "2026-12-21T10:00:00.000Z",
            is_late: false,
          },
          // Bob: a1 missing (past due), a2 draft only
          {
            id: "s4",
            assignment_id: "a2",
            enrollment_id: "e2",
            attempt_no: 1,
            status: "draft",
            submitted_at: null,
            is_late: false,
          },
        ],
        grades: [
          {
            id: "g1",
            submission_id: "s1",
            points: 80,
            graded_at: "2026-12-11T10:00:00.000Z",
            released_at: "2026-12-11T12:00:00.000Z",
          },
        ],
      },
      { now: NOW }
    );

    expect(gb.summary.studentCount).toBe(2);
    expect(gb.summary.totalPointsPossible).toBe(150);
    expect(gb.summary.completionRate).toBe(50); // 2 submitted out of 4 slots
    expect(gb.summary.missingCount).toBe(1);
    expect(gb.summary.needsGradingCount).toBe(1);
    expect(gb.summary.resubmittedCount).toBe(1);

    const alice = gb.students[0];
    expect(alice.studentName).toBe("Alice A");
    expect(alice.pointsEarned).toBe(80);
    expect(alice.gradedPointsPossible).toBe(100);
    expect(alice.gradedPercentage).toBe(80);
    expect(alice.percentage).toBe(53.3);
    expect(alice.cells[0].status).toBe("released");
    expect(alice.cells[1].status).toBe("resubmitted");

    const bob = gb.students[1];
    expect(bob.studentName).toBe("Bob B");
    expect(bob.cells[0].status).toBe("missing");
    expect(bob.cells[1].status).toBe("draft");
    expect(bob.gradedPercentage).toBeNull();
  });

  it("handles empty course (no assignments, no students) without NaN", () => {
    const gb = buildCourseGradebook({
      course: { id: "c-empty", program_id: "p1", title: "Empty", published: false },
      program: { id: "p1", name: "DTS", code: null },
      assignments: [],
      enrollments: [],
      users: [],
      submissions: [],
      grades: [],
    });
    expect(gb.summary.averagePointsEarned).toBeNull();
    expect(gb.summary.averagePercentage).toBeNull();
    expect(gb.summary.completionRate).toBeNull();
  });
});

describe("buildStudentMyGrades", () => {
  it("hides unreleased grades and unpublished courses/assignments while preserving resubmission history and upcoming due", () => {
    const res = buildStudentMyGrades(
      {
        studentUserId: "u1",
        enrollments: [
          { id: "e1", program_id: "p1", user_id: "u1", status: "enrolled", removed_at: null },
        ],
        programs: [{ id: "p1", name: "DTS", code: "DTS26" }],
        courses: [
          { id: "c1", program_id: "p1", title: "Foundations", published: true },
          { id: "c-draft", program_id: "p1", title: "Draft Course", published: false },
        ],
        assignments: [
          {
            id: "a1",
            course_id: "c1",
            title: "Reflection 1",
            due_at: "2026-12-15T23:59:00.000Z",
            allow_late: true,
            max_points: 100,
            published: true,
          },
          {
            id: "a2",
            course_id: "c1",
            title: "Reflection 2",
            due_at: "2026-12-25T12:00:00.000Z",
            allow_late: true,
            max_points: 50,
            published: true,
          },
          {
            id: "a-unpub",
            course_id: "c1",
            title: "Secret Assignment",
            due_at: "2026-12-24T12:00:00.000Z",
            allow_late: true,
            max_points: 20,
            published: false,
          },
        ],
        submissions: [
          {
            id: "s1",
            assignment_id: "a1",
            enrollment_id: "e1",
            attempt_no: 1,
            status: "submitted",
            submitted_at: "2026-12-14T10:00:00.000Z",
            is_late: false,
          },
          {
            id: "s2",
            assignment_id: "a1",
            enrollment_id: "e1",
            attempt_no: 2,
            status: "submitted",
            submitted_at: "2026-12-16T10:00:00.000Z",
            is_late: true,
          },
        ],
        grades: [
          {
            id: "g1",
            submission_id: "s1",
            points: 70,
            feedback: "Good start",
            graded_at: "2026-12-15T10:00:00.000Z",
            released_at: "2026-12-15T11:00:00.000Z",
          },
          // Unreleased grade on attempt 2 must NEVER be visible to student
          {
            id: "g2",
            submission_id: "s2",
            points: 95,
            feedback: "Internal draft note",
            graded_at: "2026-12-17T10:00:00.000Z",
            released_at: null,
          },
        ],
      },
      { now: NOW }
    );

    expect(res.courses).toHaveLength(1);
    const course = res.courses[0];
    expect(course.assignments.map((a) => a.assignmentId)).toEqual(["a1", "a2"]);

    const a1 = course.assignments[0];
    expect(a1.status).toBe("submitted"); // attempt 2 is not yet released
    expect(a1.points).toBeNull();
    expect(a1.feedback).toBeNull();
    expect(a1.resubmissionHistory).toHaveLength(2);
    expect(a1.resubmissionHistory[0].grade?.points).toBe(70);
    expect(a1.resubmissionHistory[1].grade).toBeNull();

    // Upcoming due includes a2 (48h away), excludes unpublished a-unpub
    expect(res.upcomingDue).toHaveLength(1);
    expect(res.upcomingDue[0].assignmentId).toBe("a2");
    expect(res.upcomingDue[0].hoursUntilDue).toBe(48);
  });
});
