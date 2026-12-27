import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  upsertBillingPlan,
  replaceScheduledRows,
  getCountryTierMap,
  type Tier,
} from "@/services/school-billing";
import { getXeroRegionForStudent } from "@/services/xero";
import { canManageFinance } from "@/lib/api-auth";
import { billingBlockedReason } from "@/services/school-billing";
import { createAdminClient } from "@/lib/supabase/admin";
import { nationalityForEnrollment } from "@/lib/school-billing-hydration";
import {
  buildSchedule,
  scheduleTotal,
  type BuilderChargeItem,
} from "@/lib/finance/schedule-builder";

type Preference = "standard" | "quarter_prepay" | "full_prepay";

// POST { enrollment_id, course_id, tier?, payment_preference, action }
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
  const courseId: string = body.course_id;
  const action: "preview" | "commit" = body.action ?? "preview";
  const preference: Preference = body.payment_preference ?? "standard";
  const tierOverride: Tier | undefined = body.tier;

  if (!enrollmentId || !courseId) {
    return NextResponse.json(
      { error: "enrollment_id and course_id are required" },
      { status: 400 }
    );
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

  const { data: course, error: courseErr } = await db
    .from("billing_courses")
    .select("id, program_id, arrival_date, start_date")
    .eq("id", courseId)
    .single();

  if (courseErr || !course) {
    return NextResponse.json({ error: "Course not found" }, { status: 404 });
  }

  // The users embed is null for non-admin finance viewers (users RLS), which
  // silently fell back to Tier A / za. This route already requires
  // canManageFinance, so look the nationality up with the service role when the
  // embed is missing. Both preview and commit use this value.
  const nationality = await nationalityForEnrollment(() => createAdminClient(), enrollment);

  // Resolve tier (explicit override → country tier → 'A')
  let tier: Tier = tierOverride ?? "A";
  if (!tierOverride) {
    const tierMap = await getCountryTierMap(supabase);
    const nat = (nationality ?? "").toLowerCase().trim();
    tier = tierMap[nat] ?? "A";
  }

  const { data: items } = await db
    .from("fee_charge_items")
    .select("*")
    .eq("course_id", courseId)
    .eq("tier", tier)
    .eq("active", true);

  const acceptanceDate = (
    enrollment.enrolled_at ?? new Date().toISOString()
  ).split("T")[0];

  const groupYear = course.start_date
    ? Number(String(course.start_date).split("-")[0])
    : null;

  const { rows, warnings } = buildSchedule(
    (items ?? []) as BuilderChargeItem[],
    {
      acceptanceDate,
      arrivalDate: course.arrival_date ?? null,
      groupYear,
      paymentPreference: preference,
    }
  );

  const region = getXeroRegionForStudent(nationality);

  if (action === "preview") {
    return NextResponse.json({
      success: true,
      tier,
      region,
      total: scheduleTotal(rows),
      rows,
      warnings,
    });
  }

  // ── Commit ──
  const { data: plan, error: planErr } = await upsertBillingPlan(supabase, {
    enrollment_id: enrollmentId,
    user_id: enrollment.user_id,
    program_id: enrollment.program_id,
    course_id: courseId,
    tier,
    tier_override: !!tierOverride,
    payment_preference: preference,
    xero_region: region,
    created_by: user.id,
  });

  if (planErr || !plan) {
    return NextResponse.json(
      { error: planErr?.message ?? "Failed to save plan" },
      { status: 500 }
    );
  }

  const payload = rows.map((r) => ({
    charge_item_id: r.charge_item_id ?? null,
    charge_type: r.charge_type,
    label: r.label,
    sequence: r.sequence,
    amount_zar: r.amount_zar,
    xero_item_code: r.xero_item_code,
        xero_tracking_option: r.xero_tracking_option,
    scheduled_generation_date: r.scheduled_generation_date,
    due_date: r.due_date,
    combined_group_key: r.combined_group_key,
    // The builder decides this, not the caller. Hardcoding 'scheduled' here
    // discarded the generation guard's verdict and would have let a late
    // acceptance generate an invoice dated in the past.
    status: r.status,
  }));

  const { error: rowsErr } = await replaceScheduledRows(supabase, plan.id, payload);
  if (rowsErr) {
    return NextResponse.json({ error: rowsErr.message }, { status: 500 });
  }

  return NextResponse.json({
    success: true,
    tier,
    region,
    planId: plan.id,
    total: scheduleTotal(rows),
    rowCount: rows.length,
    warnings,
  });
}
