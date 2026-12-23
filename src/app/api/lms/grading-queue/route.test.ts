import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: () => ({ select: () => ({ in: async () => ({ data: [], error: null }) }) }) }),
}));

vi.mock("@/lib/lms/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/lms/auth")>("@/lib/lms/auth");
  return {
    ...actual,
    authorizeLmsGrader: vi.fn(),
  };
});

vi.mock("@/lib/lms/grading-queue", async () => {
  const actual = await vi.importActual<typeof import("@/lib/lms/grading-queue")>(
    "@/lib/lms/grading-queue"
  );
  return {
    ...actual,
    loadGradingQueue: vi.fn(),
  };
});

import { authorizeLmsGrader } from "@/lib/lms/auth";
import { loadGradingQueue } from "@/lib/lms/grading-queue";
import { GET } from "./route";

const mockedAuth = vi.mocked(authorizeLmsGrader);
const mockedLoad = vi.mocked(loadGradingQueue);

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";

describe("GET /api/lms/grading-queue", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 401 when unauthenticated", async () => {
    mockedAuth.mockResolvedValue({
      response: NextResponse.json({ error: "Not authenticated" }, { status: 401 }),
    });
    const res = await GET(new NextRequest("http://localhost/api/lms/grading-queue"));
    expect(res.status).toBe(401);
  });

  it("returns 403 for students / unauthorized callers", async () => {
    mockedAuth.mockResolvedValue({
      response: NextResponse.json({ error: "Not authorized" }, { status: 403 }),
    });
    const res = await GET(new NextRequest("http://localhost/api/lms/grading-queue"));
    expect(res.status).toBe(403);
  });

  it("returns 400 on invalid programId or status", async () => {
    mockedAuth.mockResolvedValue({
      supabase: {} as never,
      userId: "u1",
      access: { authorized: true, scope: "all", reasons: ["unscoped_schools_or_admin"] },
    });
    const badId = await GET(
      new NextRequest("http://localhost/api/lms/grading-queue?schoolId=not-a-uuid")
    );
    expect(badId.status).toBe(400);

    const badStatus = await GET(
      new NextRequest("http://localhost/api/lms/grading-queue?status=bogus")
    );
    expect(badStatus.status).toBe(400);
  });

  it("returns 403 when a program-scoped grader queries another school", async () => {
    mockedAuth.mockResolvedValue({
      supabase: {} as never,
      userId: "u-staff",
      access: { authorized: true, scope: [P1], reasons: ["program_staff"] },
    });
    const res = await GET(
      new NextRequest(`http://localhost/api/lms/grading-queue?schoolId=${P2}`)
    );
    expect(res.status).toBe(403);
    expect(mockedLoad).not.toHaveBeenCalled();
  });

  it("returns 200 with queue payload for authorized grader", async () => {
    mockedAuth.mockResolvedValue({
      supabase: {} as never,
      userId: "u-train",
      access: { authorized: true, scope: "all", reasons: ["training_department_member"] },
    });
    mockedLoad.mockResolvedValue({
      data: {
        items: [],
        summary: {
          total: 0,
          needsGrading: 0,
          resubmitted: 0,
          gradedUnreleased: 0,
          overdueToGrade: 0,
          lateSubmissions: 0,
        },
        filters: { programId: P1, courseId: null, status: "ungraded", overdueHours: 72 },
        scope: { mode: "all", programIds: null },
      },
      error: null,
    });
    const res = await GET(
      new NextRequest(`http://localhost/api/lms/grading-queue?programId=${P1}`)
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.summary.total).toBe(0);
    expect(mockedLoad).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ programId: P1, status: "ungraded" }),
      expect.objectContaining({ emails: expect.any(Function) })
    );
  });
});
