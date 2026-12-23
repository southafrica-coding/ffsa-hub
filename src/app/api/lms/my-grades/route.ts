import { NextRequest, NextResponse } from "next/server";
import { authorizeLmsStudent, isUuid } from "@/lib/lms/auth";
import { loadStudentMyGrades } from "@/lib/lms/gradebook";

export async function GET(request: NextRequest) {
  const auth = await authorizeLmsStudent();
  if ("response" in auth) return auth.response;

  const { searchParams } = new URL(request.url);
  const programId = searchParams.get("programId") ?? searchParams.get("schoolId");
  const rawUpcomingDays = searchParams.get("upcomingDays");

  if (programId !== null && !isUuid(programId)) {
    return NextResponse.json({ error: "Invalid programId/schoolId" }, { status: 400 });
  }

  let upcomingDays = 14;
  if (rawUpcomingDays !== null) {
    const parsed = Number(rawUpcomingDays);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 90) {
      return NextResponse.json(
        { error: "upcomingDays must be between 1 and 90" },
        { status: 400 }
      );
    }
    upcomingDays = parsed;
  }

  const { data, error } = await loadStudentMyGrades(auth.supabase, auth.userId, {
    programId,
    upcomingDays,
  });

  if (error || !data) {
    return NextResponse.json({ error: error ?? "Failed to load grades" }, { status: 500 });
  }

  return NextResponse.json(data);
}
