import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

let lookupCourse: { id: string; program_id: string } | null = null;
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => makeCourseLookupClient(lookupCourse),
}));

vi.mock("@/lib/lms/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/lms/auth")>("@/lib/lms/auth");
  return {
    ...actual,
    authorizeLmsGrader: vi.fn(),
  };
});

vi.mock("@/lib/lms/gradebook", async () => {
  const actual = await vi.importActual<typeof import("@/lib/lms/gradebook")>(
    "@/lib/lms/gradebook"
  );
  return {
    ...actual,
    loadCourseGradebook: vi.fn(),
  };
});

import { authorizeLmsGrader } from "@/lib/lms/auth";
import { loadCourseGradebook } from "@/lib/lms/gradebook";
import { GET } from "./route";

const mockedAuth = vi.mocked(authorizeLmsGrader);
const mockedLoad = vi.mocked(loadCourseGradebook);

const C1 = "11111111-1111-4111-8111-111111111111";
const P1 = "22222222-2222-4222-8222-222222222222";
const P2 = "33333333-3333-4333-8333-333333333333";

function makeCourseLookupClient(course: { id: string; program_id: string } | null) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: course, error: null }),
        }),
      }),
    }),
  };
}

describe("GET /api/lms/courses/[courseId]/gradebook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 400 for invalid courseId", async () => {
    const res = await GET(new NextRequest("http://localhost/api/lms/courses/bad/gradebook"), {
      params: Promise.resolve({ courseId: "bad" }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 404 when course does not exist", async () => {
    lookupCourse = null;
    mockedAuth.mockResolvedValue({
      supabase: {} as never,
      userId: "u1",
      access: { authorized: true, scope: "all", reasons: ["unscoped_schools_or_admin"] },
    });
    const res = await GET(new NextRequest(`http://localhost/api/lms/courses/${C1}/gradebook`), {
      params: Promise.resolve({ courseId: C1 }),
    });
    expect(res.status).toBe(404);
  });

  it("returns 403 when grader is not authorized for the course's school", async () => {
    lookupCourse = { id: C1, program_id: P2 };
    mockedAuth.mockResolvedValue({
      supabase: {} as never,
      userId: "u1",
      access: { authorized: true, scope: [P1], reasons: ["program_staff"] },
    });
    const res = await GET(new NextRequest(`http://localhost/api/lms/courses/${C1}/gradebook`), {
      params: Promise.resolve({ courseId: C1 }),
    });
    expect(res.status).toBe(403);
    expect(mockedLoad).not.toHaveBeenCalled();
  });

  it("returns 200 with gradebook data for authorized grader", async () => {
    lookupCourse = { id: C1, program_id: P1 };
    mockedAuth.mockResolvedValue({
      supabase: {} as never,
      userId: "u1",
      access: { authorized: true, scope: [P1], reasons: ["program_leader"] },
    });
    mockedLoad.mockResolvedValue({
      status: "ok",
      data: {
        course: {
          id: C1,
          programId: P1,
          programName: "DTS",
          programCode: "DTS26",
          title: "Foundations",
          description: null,
          published: true,
        },
        assignments: [],
        students: [],
        summary: {
          studentCount: 0,
          assignmentCount: 0,
          publishedAssignmentCount: 0,
          totalPointsPossible: 0,
          averagePointsEarned: null,
          averagePercentage: null,
          completionRate: null,
          needsGradingCount: 0,
          resubmittedCount: 0,
          missingCount: 0,
          lateCount: 0,
        },
      },
    });
    const res = await GET(new NextRequest(`http://localhost/api/lms/courses/${C1}/gradebook`), {
      params: Promise.resolve({ courseId: C1 }),
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.course.id).toBe(C1);
  });

  it("returns 401 when unauthenticated", async () => {
    mockedAuth.mockResolvedValue({
      response: NextResponse.json({ error: "Not authenticated" }, { status: 401 }),
    });
    const res = await GET(new NextRequest(`http://localhost/api/lms/courses/${C1}/gradebook`), {
      params: Promise.resolve({ courseId: C1 }),
    });
    expect(res.status).toBe(401);
  });
});
