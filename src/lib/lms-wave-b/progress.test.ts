import { describe, expect, it, vi } from "vitest";
import { loadCourseProgress, loadMyProgress, upsertLessonProgress } from "./progress";

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const LESSON_ID = "22222222-2222-4222-8222-222222222222";
const ENROLL_ID = "33333333-3333-4333-8333-333333333333";
const STUDENT_1 = "44444444-4444-4444-8444-444444444441";
const STUDENT_2 = "44444444-4444-4444-8444-444444444442";

describe("lms-wave-b progress", () => {
  it("loads staff course progress via 543 SECURITY DEFINER RPC with student email enrichment", async () => {
    const supabase = {
      rpc: vi.fn(async () => ({
        data: [
          {
            program_id: "p1",
            program_name: "DTS",
            course_id: COURSE_ID,
            course_title: "Foundations",
            enrollment_id: ENROLL_ID,
            student_user_id: STUDENT_1,
            first_name: "Ada",
            last_name: "Lovelace",
            preferred_name: null,
            enrollment_status: "enrolled",
            viewer_role: "staff",
            total_lessons: 4,
            completed_lessons: 4,
            in_progress_lessons: 0,
            not_started_lessons: 0,
            completion_pct: 100,
            last_activity_at: "2026-12-23T10:00:00Z",
          },
          {
            program_id: "p1",
            program_name: "DTS",
            course_id: COURSE_ID,
            course_title: "Foundations",
            enrollment_id: "e2",
            student_user_id: STUDENT_2,
            first_name: "Grace",
            last_name: "Hopper",
            preferred_name: null,
            enrollment_status: "enrolled",
            viewer_role: "staff",
            total_lessons: 4,
            completed_lessons: 2,
            in_progress_lessons: 1,
            not_started_lessons: 1,
            completion_pct: 50,
            last_activity_at: "2026-12-23T09:00:00Z",
          },
        ],
        error: null,
      })),
    };

    const res = await loadCourseProgress(supabase, COURSE_ID, {
      isStaff: true,
      enrollmentId: null,
      studentLookup: async () =>
        new Map([
          [STUDENT_1, { id: STUDENT_1, firstName: "Ada", lastName: "Lovelace", preferredName: null, displayName: "Ada Lovelace", email: "ada@example.com" }],
          [STUDENT_2, { id: STUDENT_2, firstName: "Grace", lastName: "Hopper", preferredName: null, displayName: "Grace Hopper", email: "grace@example.com" }],
        ]),
    });

    expect(res.status).toBe("ok");
    if (res.status === "ok" && res.data.viewerRole === "staff") {
      expect(res.data.summary).toEqual({
        enrolledStudents: 2,
        completedStudents: 1,
        averageCompletionPct: 75,
      });
      expect(res.data.students[0].displayName).toBe("Ada Lovelace");
      expect(res.data.students[0].email).toBe("ada@example.com");
    }
  });

  it("filters loadMyProgress strictly to the authenticated user's own rows", async () => {
    const supabase = {
      rpc: vi.fn(async () => ({
        data: [
          {
            program_id: "p1",
            program_name: "DTS",
            course_id: COURSE_ID,
            course_title: "Foundations",
            enrollment_id: ENROLL_ID,
            student_user_id: STUDENT_1,
            first_name: "Ada",
            last_name: "Lovelace",
            preferred_name: null,
            enrollment_status: "enrolled",
            viewer_role: "student",
            total_lessons: 4,
            completed_lessons: 2,
            in_progress_lessons: 1,
            not_started_lessons: 1,
            completion_pct: 50,
            last_activity_at: null,
          },
          {
            program_id: "p1",
            program_name: "DTS",
            course_id: COURSE_ID,
            course_title: "Foundations",
            enrollment_id: "e2",
            student_user_id: STUDENT_2,
            first_name: "Other",
            last_name: "Student",
            preferred_name: null,
            enrollment_status: "enrolled",
            viewer_role: "staff",
            total_lessons: 4,
            completed_lessons: 4,
            in_progress_lessons: 0,
            not_started_lessons: 0,
            completion_pct: 100,
            last_activity_at: null,
          },
        ],
        error: null,
      })),
    };

    const res = await loadMyProgress(supabase, STUDENT_1);
    expect(res.status).toBe("ok");
    if (res.status === "ok") {
      expect(res.data.courses).toHaveLength(1);
      expect(res.data.summary.overallCompletionPct).toBe(50);
    }
  });

  it("normalizes completed progressPct to 100 and validates inputs", async () => {
    const bad = await upsertLessonProgress(
      {},
      { courseId: COURSE_ID, enrollmentId: ENROLL_ID, studentUserId: STUDENT_1, body: { lessonId: "bad", status: "completed" } }
    );
    expect(bad.status).toBe("bad_request");

    let capturedPayload: Record<string, unknown> | null = null;
    const supabase = {
      from: vi.fn(() => ({
        upsert: (payload: Record<string, unknown>) => {
          capturedPayload = payload;
          return {
            select: () => ({
              single: async () => ({
                data: {
                  id: "lp-1",
                  ...payload,
                  started_at: "2026-12-23T10:00:00Z",
                  completed_at: "2026-12-23T10:05:00Z",
                  created_at: "2026-12-23T10:00:00Z",
                  updated_at: "2026-12-23T10:05:00Z",
                },
                error: null,
              }),
            }),
          };
        },
      })),
    };

    const ok = await upsertLessonProgress(supabase, {
      courseId: COURSE_ID,
      enrollmentId: ENROLL_ID,
      studentUserId: STUDENT_1,
      body: { lessonId: LESSON_ID, status: "completed", lastPositionSeconds: 180 },
    });
    expect(ok.status).toBe("ok");
    expect((capturedPayload as Record<string, unknown> | null)?.progress_pct).toBe(100);
  });
});
