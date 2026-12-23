import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthedUser } from "@/lib/api-auth";
import { accountIsActive } from "@/lib/auth/grant-scope";
import { isAssignedEvaluator, isPrayerRoomEvaluator, isPrayerRoomStaff } from "@/lib/auth/prayer-room-access";
import { decideApplication, getApplicationById } from "@/services/prayer-room-applications";
import {
  isEvaluationFunnelStage,
  mapApplicationRowToFunnelDto,
  mapRawStatusToStage,
  mapStageToRawStatus,
  notifyEvaluationStageChange,
  validateFunnelTransition,
  type EvaluationFunnelStage,
} from "../_lib";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function authUser() {
  const supabase = await createClient();
  const user = await getAuthedUser(supabase);
  return { supabase, user };
}

export async function GET(_request: Request, { params }: Ctx) {
  const { supabase, user } = await authUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!(await accountIsActive(supabase, user.id))) return NextResponse.json({ error: "Not authorized" }, { status: 403 });

  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Candidate not found" }, { status: 404 });
  const { data: app, error } = await getApplicationById(createAdminClient(), id);
  if (error || !app) return NextResponse.json({ error: "Candidate not found" }, { status: 404 });

  const [staff, evaluator] = await Promise.all([isPrayerRoomStaff(supabase, user.id), isPrayerRoomEvaluator(supabase, user.id)]);
  const canSeeAll = staff || evaluator;
  if (!canSeeAll && app.applicant_id !== user.id) return NextResponse.json({ error: "Candidate not found" }, { status: 404 });

  const candidate = mapApplicationRowToFunnelDto(app as Record<string, unknown>, { includePrivateNotes: canSeeAll });
  if (!candidate) return NextResponse.json({ error: "Candidate not found" }, { status: 404 });
  return NextResponse.json({ candidate });
}

/**
 * PATCH { stage, evaluatorId?, notes?, metAt? }
 * Moves a candidate through applied -> scheduled -> evaluated -> signed_off | coaching.
 * The status update is guarded on the status we read, so concurrent moves return 409.
 */
export async function PATCH(request: Request, { params }: Ctx) {
  const { supabase, user } = await authUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!(await accountIsActive(supabase, user.id))) return NextResponse.json({ error: "Not authorized" }, { status: 403 });

  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Candidate not found" }, { status: 404 });
  const rawBody = await request.json().catch(() => null);
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const body = rawBody as Record<string, unknown>;
  const nextStageRaw = body.stage ?? body.nextStage ?? body.next_stage;
  if (!isEvaluationFunnelStage(nextStageRaw)) {
    return NextResponse.json({ error: "stage must be one of applied, scheduled, evaluated, signed_off, coaching" }, { status: 400 });
  }
  const nextStage: EvaluationFunnelStage = nextStageRaw;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: existing, error: loadErr } = await getApplicationById(admin, id);
  if (loadErr || !existing) return NextResponse.json({ error: "Candidate not found" }, { status: 404 });

  const [staff, evaluatorPerm, assigned] = await Promise.all([
    isPrayerRoomStaff(supabase, user.id),
    isPrayerRoomEvaluator(supabase, user.id),
    isAssignedEvaluator(supabase, user.id, id),
  ]);

  if (existing.applicant_id === user.id) {
    return NextResponse.json({ error: "You cannot evaluate or decide your own application" }, { status: 403 });
  }

  const currentStage = mapRawStatusToStage(existing.status);
  if (!currentStage) return NextResponse.json({ error: "This application was withdrawn" }, { status: 409 });

  if (nextStage === "scheduled" || nextStage === "applied") {
    if (!staff) return NextResponse.json({ error: "Only prayer room coordinators can schedule or reset evaluations" }, { status: 403 });
  } else if (!staff && !assigned && !(evaluatorPerm && !existing.evaluator_id)) {
    return NextResponse.json({ error: "Only prayer room coordinators or the assigned evaluator can advance this candidate" }, { status: 403 });
  }

  const check = validateFunnelTransition(currentStage, nextStage);
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });

  const pick = (...keys: string[]) => {
    for (const k of keys) if (typeof body[k] === "string") return (body[k] as string).trim() || null;
    return null;
  };
  const notes = pick("notes", "decisionNote", "decision_note");
  if (notes && notes.length > 4000) return NextResponse.json({ error: "notes must be 4000 characters or fewer" }, { status: 400 });
  const metAt = pick("metAt", "met_at");
  if (metAt && Number.isNaN(Date.parse(metAt))) return NextResponse.json({ error: "metAt must be a valid date" }, { status: 400 });
  const evaluatorId = pick("evaluatorId", "evaluator_id") ?? (existing.evaluator_id as string | null) ?? null;

  const conflict = () => NextResponse.json({ error: "This candidate just changed stage. Reload and try again." }, { status: 409 });

  if (nextStage === "scheduled") {
    if (!evaluatorId || !UUID_RE.test(evaluatorId)) {
      return NextResponse.json({ error: "evaluatorId is required when moving a candidate to scheduled" }, { status: 400 });
    }
    const { data: ev } = await admin.from("users").select("id, is_active").eq("id", evaluatorId).maybeSingle();
    if (!ev || ev.is_active === false) return NextResponse.json({ error: "evaluatorId is not an active Hub user" }, { status: 400 });
    const { data: rows, error } = await admin
      .from("prayer_room_applications")
      .update({ status: "assigned", evaluator_id: evaluatorId, assigned_by: user.id, assigned_at: new Date().toISOString() })
      .eq("id", id)
      .eq("status", existing.status)
      .select("id");
    if (error) return NextResponse.json({ error: "Could not schedule evaluation" }, { status: 500 });
    if (!rows || rows.length === 0) return conflict();
  } else if (nextStage === "evaluated") {
    const { data: rows, error } = await admin
      .from("prayer_room_applications")
      .update({ status: "evaluated" })
      .eq("id", id)
      .eq("status", existing.status)
      .select("id");
    if (error) return NextResponse.json({ error: "Could not record evaluation" }, { status: 500 });
    if (!rows || rows.length === 0) return conflict();
    const { error: evalErr } = await admin.from("prayer_room_evaluations").insert({
      application_id: id,
      evaluator_id: user.id,
      notes,
      met_at: metAt ?? new Date().toISOString(),
    });
    if (evalErr) console.error("[prayer-room/evaluations/funnel] evaluation note insert failed", evalErr);
  } else if (nextStage === "signed_off" || nextStage === "coaching") {
    // decideApplication keeps the existing side effects (member + seat sign-off on approve).
    const { data: claimed, error: claimErr } = await admin
      .from("prayer_room_applications")
      .update({ status: nextStage === "signed_off" ? "approved" : "denied" })
      .eq("id", id)
      .eq("status", existing.status)
      .select("id");
    if (claimErr) return NextResponse.json({ error: "Could not record decision" }, { status: 500 });
    if (!claimed || claimed.length === 0) return conflict();
    const { error } = await decideApplication(admin, { id, approve: nextStage === "signed_off", decided_by: user.id, decision_note: notes });
    if (error) return NextResponse.json({ error: "Could not record decision" }, { status: 500 });
  } else if (nextStage === "applied") {
    const { data: rows, error } = await admin
      .from("prayer_room_applications")
      .update({ status: mapStageToRawStatus("applied"), evaluator_id: null, assigned_by: null, assigned_at: null })
      .eq("id", id)
      .eq("status", existing.status)
      .select("id");
    if (error) return NextResponse.json({ error: "Could not reset candidate stage" }, { status: 500 });
    if (!rows || rows.length === 0) return conflict();
  }

  const { data: updated } = await getApplicationById(admin, id);
  const candidate = updated ? mapApplicationRowToFunnelDto(updated as Record<string, unknown>, { includePrivateNotes: true }) : null;

  const emailUserIds = Array.from(new Set([existing.applicant_id, evaluatorId].filter((x): x is string => Boolean(x))));
  const emailMap = new Map<string, string | null>();
  if (emailUserIds.length > 0) {
    const { data: userRows } = await admin.from("users").select("id, email").in("id", emailUserIds);
    for (const u of (userRows ?? []) as Array<{ id: string; email?: string | null }>) emailMap.set(u.id, u.email?.trim() || null);
  }

  const slackNotification = await notifyEvaluationStageChange({
    nextStage,
    applicantName: candidate?.applicantName ?? null,
    applicantEmail: emailMap.get(existing.applicant_id) ?? null,
    evaluatorName: candidate?.evaluatorName ?? null,
    evaluatorEmail: evaluatorId ? (emailMap.get(evaluatorId) ?? null) : null,
    evaluatorNote: notes,
    metAt,
  });

  return NextResponse.json({
    candidate,
    transition: { from: currentStage, to: nextStage, actorId: user.id, at: new Date().toISOString(), notes },
    slackNotification,
  });
}
