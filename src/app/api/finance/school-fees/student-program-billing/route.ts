import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { canManageFinance } from "@/lib/api-auth";
import { getCountryTierMap, type Tier } from "@/services/school-billing";
import { getXeroRegionForStudent } from "@/services/xero";
import { billingBlockedReason } from "@/services/school-billing";
import { commitWholeProgramPlan, commitSegmentPlans } from "@/services/billing-plan-builder";
import { createAdminClient } from "@/lib/supabase/admin";
import { nationalityForEnrollment } from "@/lib/school-billing-hydration";
import {
  buildSchedule,
  scheduleTotal,
  type BuilderChargeItem,
  type ScheduleRow,
} from "@/lib/finance/schedule-builder";

type Preference = "standard" | "quarter_prepay" | "full_prepay";

// Program-centric billing.
// POST { enrollment_id, whole_program?: boolean, course_ids?: string[],
//        tier?, payment_preference, action: 'preview' | 'commit' }
//  • whole_program=true  → bills the program-level whole-program structure
//  • otherwise           → bills the selected courses (auto-trims the rest)
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  if (!(await canManageFinance(supabase, user.id))) {
    return NextResponse.json(
      { error: "You don't have permission to manage finance settings" },
      { status: 403 }
    );
  }

  const body = await request.json();
  const enrollmentId: string = body.enrollment_id;
  const wholeProgram: boolean = !!body.whole_program;
  const selected: string[] = Array.isArray(body.course_ids) ? body.course_ids : [];
  const action: "preview" | "commit" = body.action ?? "preview";
  const preference: Preference = body.payment_preference ?? "standard";
  const tierOverride: Tier | undefined = body.tier;

  if (!enrollmentId) {
    return NextResponse.json({ error: "enrollment_id is required" }, { status: 400 });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  const { data: enrollment, error: enrErr } = await db
    .from("enrollments")
    .select(
      "id, user_id, program_id, enrolled_at, users!enrollments_user_id_fkey(id, nationality)"
    )
    .eq("id", enrollmentId)
    .single();
  if (enrErr || !enrollment) {
    return NextResponse.json({ error: "Enrollment not found" }, { status: 404 });
  }

  // A school billed outside the Hub must never have charges scheduled against
  // it (docs/redesign/09-going-live.md). The database refuses this too; this
  // answers with a sentence a person can act on rather than a constraint error.
  const blocked = await billingBlockedReason(supabase, enrollment.program_id);
  if (blocked) {
    return NextResponse.json({ error: blocked }, { status: 409 });
  }

  // The users embed is null for non-admin finance viewers (users RLS), which
  // silently fell back to Tier A. This route already requires canManageFinance,
  // so look the nationality up with the service role when the embed is missing.
  const nationality = await nationalityForEnrollment(() => createAdminClient(), enrollment);

  let tier: Tier = tierOverride ?? "A";
  if (!tierOverride) {
    const tierMap = await getCountryTierMap(supabase);
    const nat = (nationality ?? "").toLowerCase().trim();
    tier = tierMap[nat] ?? "A";
  }
  const region = getXeroRegionForStudent(nationality);
  const acceptanceDate = (
    enrollment.enrolled_at ?? new Date().toISOString()
  ).split("T")[0];

  // ── WHOLE PROGRAM ──────────────────────────────────────────
  if (wholeProgram) {
    const { data: items } = await db
      .from("program_charge_items")
      .select("*")
      .eq("program_id", enrollment.program_id)
      .eq("tier", tier)
      .eq("active", true);

    const { rows, warnings } = buildSchedule((items ?? []) as BuilderChargeItem[], {
      acceptanceDate,
      arrivalDate: null,
      groupYear: null,
      paymentPreference: preference,
    });
    const total = scheduleTotal(rows);

    if (action === "preview") {
      return NextResponse.json({
        success: true,
        tier,
        region,
        grandTotal: total,
        perPhase: [
          { course: { id: "whole", code: "PROGRAM", name: "Whole Program" }, total, count: rows.length },
        ],
        rows: rows.map((r) => ({ ...r, phase: "PROGRAM" })),
        warnings,
      });
    }

    const committed = await commitWholeProgramPlan(supabase, {
      enrollmentId,
      userId: enrollment.user_id,
      programId: enrollment.program_id,
      tier,
      tierOverride: !!tierOverride,
      preference,
      region,
      createdBy: user.id,
      acceptanceDate,
    });
    if (!committed.ok) {
      return NextResponse.json(
        { error: committed.error ?? "Failed to save plan" },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      tier,
      region,
      grandTotal: total,
      phasesBilled: 1,
      phasesTrimmed: 0,
      warnings,
    });
  }

  // ── INDIVIDUAL COURSES ─────────────────────────────────────
  const { data: courses } = await db
    .from("billing_courses")
    .select("id, code, name, sequence, arrival_date, start_date")
    .eq("program_id", enrollment.program_id)
    .order("sequence", { ascending: true });

  const allCourses = courses ?? [];
  const selectedSet = new Set(selected);

  const warnings: string[] = [];
  const perPhase: Array<{
    course: { id: string; code: string; name: string };
    rows: ScheduleRow[];
    total: number;
  }> = [];

  for (const course of allCourses) {
    if (!selectedSet.has(course.id)) continue;
    const { data: items } = await db
      .from("fee_charge_items")
      .select("*")
      .eq("course_id", course.id)
      .eq("tier", tier)
      .eq("active", true);
    const groupYear = course.start_date
      ? Number(String(course.start_date).split("-")[0])
      : null;
    const built = buildSchedule((items ?? []) as BuilderChargeItem[], {
      acceptanceDate,
      arrivalDate: course.arrival_date ?? null,
      groupYear,
      paymentPreference: preference,
    });
    built.warnings.forEach((w) => warnings.push(`${course.name}: ${w}`));
    perPhase.push({
      course: { id: course.id, code: course.code, name: course.name },
      rows: built.rows,
      total: scheduleTotal(built.rows),
    });
  }

  const combined = perPhase
    .flatMap((p) => p.rows.map((r) => ({ ...r, phase: p.course.code })))
    .sort((a, b) => (a.due_date < b.due_date ? -1 : 1));
  const grandTotal = perPhase.reduce((s, p) => s + p.total, 0);

  if (action === "preview") {
    return NextResponse.json({
      success: true,
      tier,
      region,
      grandTotal,
      perPhase: perPhase.map((p) => ({ course: p.course, total: p.total, count: p.rows.length })),
      rows: combined,
      warnings,
    });
  }

  const committed = await commitSegmentPlans(supabase, {
    enrollmentId,
    userId: enrollment.user_id,
    programId: enrollment.program_id,
    courseIds: selected,
    tier,
    tierOverride: !!tierOverride,
    preference,
    region,
    createdBy: user.id,
    acceptanceDate,
  });
  if (!committed.ok) {
    return NextResponse.json(
      { error: committed.error ?? "Failed to save plan" },
      { status: 500 }
    );
  }

  return NextResponse.json({
    success: true,
    tier,
    region,
    grandTotal,
    phasesBilled: selectedSet.size,
    phasesTrimmed: allCourses.length - selectedSet.size,
    warnings,
  });
}
