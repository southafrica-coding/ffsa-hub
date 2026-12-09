import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { userCanManageProgram } from "@/lib/auth/check-schools-access";
import { previewWriteRefusal } from "@/lib/preview-writes";
import { wrapUpSchool } from "@/services/schools";
import {
  isWrapUpStatus,
  schoolEndDate,
  todayInJohannesburg,
  validateWrapUpPayload,
  wrapUpCompletedAt,
  type WrapUpOutcome,
} from "@/lib/schools/wrap-up";

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const refusal = previewWriteRefusal();
  if (refusal) return NextResponse.json(refusal.body, { status: refusal.status });

  const body = await request.json().catch(() => null);
  const programId = typeof body?.programId === "string" ? body.programId : "";
  const rawOutcomes = Array.isArray(body?.outcomes) ? body.outcomes : null;
  if (!programId || !rawOutcomes) {
    return NextResponse.json({ error: "programId and outcomes are required" }, { status: 400 });
  }

  const outcomes: WrapUpOutcome[] = [];
  for (const row of rawOutcomes) {
    if (!row || typeof row.id !== "string" || typeof row.status !== "string" || !isWrapUpStatus(row.status)) {
      return NextResponse.json(
        { error: "Each outcome needs a student and a valid status." },
        { status: 400 }
      );
    }
    outcomes.push({ id: row.id, status: row.status });
  }

  if (!(await userCanManageProgram(supabase, user.id, programId))) {
    return NextResponse.json({ error: "Not authorized" }, { status: 403 });
  }

  const admin = createAdminClient();
  // billing_courses is not in the generated Database typings.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = admin as any;

  const { data: program, error: programError } = await db
    .from("programs")
    .select("id, wrapped_up_at")
    .eq("id", programId)
    .maybeSingle();
  if (programError || !program) {
    return NextResponse.json({ error: "Program not found" }, { status: 404 });
  }

  const { data: courses } = await db
    .from("billing_courses")
    .select("end_date, status")
    .eq("program_id", programId);

  const { data: arrived } = await db
    .from("enrollments")
    .select("id")
    .eq("program_id", programId)
    .eq("status", "arrived")
    .is("removed_at", null);

  const endDate = schoolEndDate(courses ?? []);
  const arrivedIds = (arrived ?? []).map((row: { id: string }) => row.id);
  const check = validateWrapUpPayload({
    today: todayInJohannesburg(),
    endDate,
    wrappedUpAt: program.wrapped_up_at ?? null,
    arrivedIds,
    outcomes,
  });
  if (!check.ok) {
    return NextResponse.json({ error: check.error }, { status: check.status });
  }

  const completedAt = wrapUpCompletedAt(endDate!);
  const result = await wrapUpSchool(db, {
    programId,
    outcomes,
    completedAt,
    wrappedUpBy: user.id,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  await db.from("audit_logs").insert({
    user_id: user.id,
    action: "wrap_up_school",
    resource_type: "programs",
    resource_id: programId,
  });

  return NextResponse.json({
    success: true,
    updated: result.updated,
    completedAt: result.completedAt,
  });
}
