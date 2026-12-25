import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/grant-scope", () => ({ accountIsActive: vi.fn() }));
vi.mock("@/lib/auth/schools-program-access", () => ({
  getAccessibleSchoolsProgramIds: vi.fn(),
}));

import { getAccessibleSchoolsProgramIds } from "@/lib/auth/schools-program-access";
import { isMissingLmsObject, isUuid, resolveCourseAccess } from "./auth";

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const PROGRAM_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const ENROLLMENT_ID = "44444444-4444-4444-8444-444444444444";

function makeMockSupabase(opts: {
  course?: { id: string; program_id: string; published: boolean } | null;
  trainingMember?: boolean;
  trainingMinistryActive?: boolean;
  trainingManageRpc?: boolean;
  trainingViewRpc?: boolean;
  isLeader?: boolean;
  isStaff?: boolean;
  enrollments?: Array<{ id: string; status: string }>;
}) {
  return {
    rpc: vi.fn(async (name: string) => {
      if (name === "lms_training_can_manage") return { data: Boolean(opts.trainingManageRpc), error: null };
      if (name === "lms_training_can_view") return { data: Boolean(opts.trainingViewRpc), error: null };
      return { data: false, error: null };
    }),
    from: vi.fn((table: string) => {
      const eqs: Array<[string, unknown]> = [];
      const chain = {
        select: () => chain,
        eq: (col: string, val: unknown) => {
          eqs.push([col, val]);
          return chain;
        },
        is: () => chain,
        order: () => chain,
        limit: async () => {
          if (table === "enrollments") return { data: opts.enrollments ?? [], error: null };
          return { data: [], error: null };
        },
        maybeSingle: async () => {
          if (table === "lms_courses") return { data: opts.course ?? null, error: null };
          if (table === "staff_ministries") {
            // Model the DB filter: an inactive Training department matches no row
            // once the query requires is_active = true.
            const requiresActive = eqs.some(([c, v]) => c === "is_active" && v === true);
            if (opts.trainingMinistryActive === false && requiresActive) return { data: null, error: null };
            return { data: { id: "min-training" }, error: null };
          }
          if (table === "staff_ministry_members") {
            return { data: opts.trainingMember ? { staff_ministry_id: "min-training" } : null, error: null };
          }
          if (table === "program_leaders") {
            return { data: opts.isLeader ? { program_id: PROGRAM_ID } : null, error: null };
          }
          if (table === "program_staff") {
            return { data: opts.isStaff ? { program_id: PROGRAM_ID } : null, error: null };
          }
          return { data: null, error: null };
        },
      };
      return chain;
    }),
  };
}

describe("lms-wave-b auth", () => {
  it("validates UUIDs and detects pre-migration missing objects for 503 fallback", () => {
    expect(isUuid(COURSE_ID)).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isMissingLmsObject({ code: "42P01", message: "relation does not exist" })).toBe(true);
    expect(isMissingLmsObject({ code: "42883", message: "function does not exist" })).toBe(true);
    expect(isMissingLmsObject({ code: "PGRST202", message: "Could not find the function" })).toBe(true);
    expect(isMissingLmsObject({ code: "PGRST205", message: "Could not find the table" })).toBe(true);
    expect(isMissingLmsObject({ code: "42501", message: "permission denied" })).toBe(false);
  });

  it("grants cross-school manage/grade/view access to active Training department members", async () => {
    vi.mocked(getAccessibleSchoolsProgramIds).mockResolvedValue([]);
    const supabase = makeMockSupabase({
      course: { id: COURSE_ID, program_id: PROGRAM_ID, published: false },
      trainingMember: true,
    });

    const res = await resolveCourseAccess(supabase, USER_ID, COURSE_ID);
    expect(res.status).toBe("ok");
    if (res.status === "ok") {
      expect(res.access.canManage).toBe(true);
      expect(res.access.canGrade).toBe(true);
      expect(res.access.canViewStaff).toBe(true);
      expect(res.access.isEnrolledStudent).toBe(false);
    }
  });

  it("S6: denies Training-member access when the Training department itself is inactive (matches 540)", async () => {
    vi.mocked(getAccessibleSchoolsProgramIds).mockResolvedValue([]);
    const supabase = makeMockSupabase({
      course: { id: COURSE_ID, program_id: PROGRAM_ID, published: true },
      trainingMember: true,
      trainingMinistryActive: false,
    });

    const res = await resolveCourseAccess(supabase, USER_ID, COURSE_ID);
    expect(res.status).toBe("ok");
    if (res.status === "ok") {
      expect(res.access.canManage).toBe(false);
      expect(res.access.canGrade).toBe(false);
      expect(res.access.canViewStaff).toBe(false);
    }
  });

  it("S6: grants Training-member access when the Training department is active", async () => {
    vi.mocked(getAccessibleSchoolsProgramIds).mockResolvedValue([]);
    const supabase = makeMockSupabase({
      course: { id: COURSE_ID, program_id: PROGRAM_ID, published: true },
      trainingMember: true,
      trainingMinistryActive: true,
    });

    const res = await resolveCourseAccess(supabase, USER_ID, COURSE_ID);
    expect(res.status).toBe("ok");
    if (res.status === "ok") {
      expect(res.access.canManage).toBe(true);
      expect(res.access.canGrade).toBe(true);
    }
  });

  it("grants grade/view (not manage) to program staff without Training membership", async () => {
    vi.mocked(getAccessibleSchoolsProgramIds).mockResolvedValue([]);
    const supabase = makeMockSupabase({
      course: { id: COURSE_ID, program_id: PROGRAM_ID, published: true },
      isStaff: true,
    });

    const res = await resolveCourseAccess(supabase, USER_ID, COURSE_ID);
    expect(res.status).toBe("ok");
    if (res.status === "ok") {
      expect(res.access.canManage).toBe(false);
      expect(res.access.canGrade).toBe(true);
      expect(res.access.canViewStaff).toBe(true);
    }
  });

  it("recognizes active student enrollment and ignores dismissed enrollments", async () => {
    vi.mocked(getAccessibleSchoolsProgramIds).mockResolvedValue([]);
    const supabase = makeMockSupabase({
      course: { id: COURSE_ID, program_id: PROGRAM_ID, published: true },
      enrollments: [
        { id: "dismissed-id", status: "dismissed" },
        { id: ENROLLMENT_ID, status: "enrolled" },
      ],
    });

    const res = await resolveCourseAccess(supabase, USER_ID, COURSE_ID);
    expect(res.status).toBe("ok");
    if (res.status === "ok") {
      expect(res.access.canViewStaff).toBe(false);
      expect(res.access.isEnrolledStudent).toBe(true);
      expect(res.access.enrollmentId).toBe(ENROLLMENT_ID);
    }
  });
});
