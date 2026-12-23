import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

vi.mock("@/lib/lms/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/lms/auth")>("@/lib/lms/auth");
  return {
    ...actual,
    authorizeLmsStudent: vi.fn(),
  };
});

vi.mock("@/lib/lms/gradebook", async () => {
  const actual = await vi.importActual<typeof import("@/lib/lms/gradebook")>(
    "@/lib/lms/gradebook"
  );
  return {
    ...actual,
    loadStudentMyGrades: vi.fn(),
  };
});

import { authorizeLmsStudent } from "@/lib/lms/auth";
import { loadStudentMyGrades } from "@/lib/lms/gradebook";
import { GET } from "./route";

const mockedAuth = vi.mocked(authorizeLmsStudent);
const mockedLoad = vi.mocked(loadStudentMyGrades);

describe("GET /api/lms/my-grades", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 401 when unauthenticated", async () => {
    mockedAuth.mockResolvedValue({
      response: NextResponse.json({ error: "Not authenticated" }, { status: 401 }),
    });
    const res = await GET(new NextRequest("http://localhost/api/lms/my-grades"));
    expect(res.status).toBe(401);
  });

  it("returns 400 on invalid programId or upcomingDays", async () => {
    mockedAuth.mockResolvedValue({ supabase: {} as never, userId: "u-stu" });
    const badProg = await GET(
      new NextRequest("http://localhost/api/lms/my-grades?programId=bad")
    );
    expect(badProg.status).toBe(400);

    const badDays = await GET(
      new NextRequest("http://localhost/api/lms/my-grades?upcomingDays=0")
    );
    expect(badDays.status).toBe(400);
  });

  it("returns 200 with student grades summary", async () => {
    mockedAuth.mockResolvedValue({ supabase: {} as never, userId: "u-stu" });
    mockedLoad.mockResolvedValue({
      data: {
        studentUserId: "u-stu",
        courses: [],
        upcomingDue: [],
        summary: {
          enrolledCourses: 0,
          totalAssignments: 0,
          submittedAssignments: 0,
          gradedAssignments: 0,
          missingAssignments: 0,
          upcomingCount: 0,
          overallPointsEarned: 0,
          overallGradedPointsPossible: 0,
          overallPercentage: null,
        },
      },
      error: null,
    });
    const res = await GET(new NextRequest("http://localhost/api/lms/my-grades?upcomingDays=7"));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.studentUserId).toBe("u-stu");
    expect(mockedLoad).toHaveBeenCalledWith(
      expect.anything(),
      "u-stu",
      expect.objectContaining({ upcomingDays: 7 })
    );
  });
});
