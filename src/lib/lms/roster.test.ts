import { describe, expect, it } from "vitest";
import { createFakeSupabase, type FakeQuery } from "@/lib/testing/fake-supabase";
import { loadAuthorizedRoster, fetchAllPages, isMissingRpc } from "./roster";
import { loadGradingQueue } from "./grading-queue";
import { loadCourseGradebook } from "./gradebook";

// Models RLS as Hub Review probed it (PR #899 M1/M2):
//   enrollments: 0 rows for program staff / leaders / Training members
//   users: own row only for non-admins
// 541 lms_gradebook_rows answers as SECURITY DEFINER with the staff roster.

const P1 = "p1";
const C1 = "c1";

const rpcRows = [
  {
    program_id: P1, program_name: "DTS", course_id: C1, course_title: "Foundations",
    enrollment_id: "e1", student_user_id: "s1", first_name: "Ana", last_name: "Smith",
    preferred_name: null, enrollment_status: "enrolled", viewer_role: "staff",
  },
  {
    program_id: P1, program_name: "DTS", course_id: C1, course_title: "Foundations",
    enrollment_id: "e2", student_user_id: "s2", first_name: "Ben", last_name: "Jones",
    preferred_name: "Benny", enrollment_status: "did_not_graduate", viewer_role: "staff",
  },
];

function trainingGraderClient(opts: { rpcMissing?: boolean } = {}) {
  const touched: string[] = [];
  const fake = createFakeSupabase({
    user: { id: "training-member" },
    resolve: (q: FakeQuery) => {
      touched.push(q.rpc ? `rpc:${q.rpc.name}` : q.table);
      if (q.rpc?.name === "lms_gradebook_rows") {
        if (opts.rpcMissing) return { error: { code: "PGRST202", message: "Could not find the function" } };
        return { data: rpcRows };
      }
      if (q.table === "enrollments") return { data: [] }; // RLS hides them
      if (q.table === "users") return { data: [] }; // RLS: own row only
      if (q.table === "lms_courses") {
        return { data: [{ id: C1, program_id: P1, title: "Foundations", description: null, published: true }] };
      }
      if (q.table === "programs") return { data: [{ id: P1, name: "DTS", code: "DTS26" }] };
      if (q.table === "lms_assignments") {
        return {
          data: [{ id: "a1", course_id: C1, title: "Essay", due_at: "2026-12-20T00:00:00Z", allow_late: true, max_points: 100, published: true }],
        };
      }
      if (q.table === "lms_submissions") {
        return {
          data: [
            { id: "sub1", assignment_id: "a1", enrollment_id: "e1", attempt_no: 1, status: "submitted", submitted_at: "2026-12-19T00:00:00Z", is_late: false },
            { id: "sub2", assignment_id: "a1", enrollment_id: "e2", attempt_no: 1, status: "submitted", submitted_at: "2026-12-19T01:00:00Z", is_late: false },
          ],
        };
      }
      if (q.table === "lms_grades") return { data: [] };
      return { data: [] };
    },
  });
  return { client: fake.client, touched };
}

describe("541 roster for graders (M1/M2)", () => {
  it("returns roster + names from lms_gradebook_rows and fills emails via injected lookup", async () => {
    const { client, touched } = trainingGraderClient();
    const res = await loadAuthorizedRoster(client, { courseId: C1 }, async (ids) => {
      expect(ids.sort()).toEqual(["s1", "s2"]);
      return new Map([["s1", "ana@example.com"]]);
    });
    expect(res.error).toBeNull();
    expect(res.data!.enrollments.map((e) => e.id)).toEqual(["e1", "e2"]);
    expect(res.data!.users.find((u) => u.id === "s1")!.email).toBe("ana@example.com");
    expect(touched).not.toContain("enrollments");
    expect(touched).not.toContain("users");
  });

  it("grading queue is non-empty with real names for a Training member", async () => {
    const { client, touched } = trainingGraderClient();
    const res = await loadGradingQueue(
      client,
      { scope: "all", now: new Date("2026-12-23T00:00:00Z") },
      { emails: async () => new Map([["s2", "ben@example.com"]]) }
    );
    expect(res.error).toBeNull();
    expect(res.data!.items.map((i) => i.studentName)).toEqual(["Ana Smith", "Benny Jones"]);
    expect(res.data!.items[1].studentEmail).toBe("ben@example.com");
    expect(touched).not.toContain("enrollments");
    expect(touched).not.toContain("users");
  });

  it("course gradebook lists the roster with real names for a Training member", async () => {
    const { client, touched } = trainingGraderClient();
    const res = await loadCourseGradebook(client, C1, {}, { emails: async () => new Map() });
    expect(res.status).toBe("ok");
    if (res.status !== "ok") return;
    expect(res.data.students.map((s) => s.studentName).sort()).toEqual(["Ana Smith", "Benny Jones"]);
    expect(touched).not.toContain("enrollments");
    expect(touched).not.toContain("users");
  });

  it("surfaces a missing 541 RPC as an error instead of an empty queue", async () => {
    const { client } = trainingGraderClient({ rpcMissing: true });
    const res = await loadGradingQueue(client, { scope: "all" });
    expect(res.data).toBeNull();
    expect(isMissingRpc(res.error)).toBe(true);
  });

  it("pages past the 1,000-row PostgREST cap", async () => {
    const all = Array.from({ length: 2300 }, (_, i) => ({ i }));
    const res = await fetchAllPages<{ i: number }>(() => ({
      range: async (from, to) => ({ data: all.slice(from, to + 1), error: null }),
    }));
    expect(res.data).toHaveLength(2300);
  });
});
