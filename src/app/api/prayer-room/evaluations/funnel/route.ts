import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthedUser } from "@/lib/api-auth";
import { accountIsActive } from "@/lib/auth/grant-scope";
import { isPrayerRoomEvaluator, isPrayerRoomStaff } from "@/lib/auth/prayer-room-access";
import {
  EVALUATION_FUNNEL_STAGES,
  isEvaluationFunnelStage,
  mapApplicationRowToFunnelDto,
  mapStageToRawStatuses,
  type EvaluationFunnelStage,
  type FunnelCandidateDto,
} from "./_lib";

export const dynamic = "force-dynamic";

const APPLICATION_SELECT = `
  *,
  applicant:applicant_id(id, first_name, last_name, preferred_name),
  evaluator:evaluator_id(id, first_name, last_name, preferred_name),
  skills:prayer_room_application_skills(label:label_id(id, name, category)),
  seats:prayer_room_application_seats(seat_type_id, previously_evaluated),
  evaluations:prayer_room_evaluations(id, notes, met_at, created_at, evaluator_id)
`;

export async function GET(request: Request) {
  const supabase = await createClient();
  const user = await getAuthedUser(supabase);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!(await accountIsActive(supabase, user.id))) return NextResponse.json({ error: "Not authorized" }, { status: 403 });

  const url = new URL(request.url);
  const stageParam = url.searchParams.get("stage");
  const mineOnly = url.searchParams.get("mine") === "true";
  if (stageParam && !isEvaluationFunnelStage(stageParam)) {
    return NextResponse.json({ error: "Invalid funnel stage filter" }, { status: 400 });
  }

  const [staff, evaluator] = await Promise.all([
    isPrayerRoomStaff(supabase, user.id),
    isPrayerRoomEvaluator(supabase, user.id),
  ]);
  const canSeeAll = staff || evaluator;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query = (createAdminClient() as any)
    .from("prayer_room_applications")
    .select(APPLICATION_SELECT)
    .order("created_at", { ascending: false });
  if (!canSeeAll) query = query.eq("applicant_id", user.id);
  else if (mineOnly) query = query.eq("evaluator_id", user.id);
  if (stageParam && isEvaluationFunnelStage(stageParam)) query = query.in("status", mapStageToRawStatuses(stageParam));

  const { data, error } = await query;
  if (error) {
    console.error("[prayer-room/evaluations/funnel] list failed", error);
    return NextResponse.json({ error: "Could not load evaluation funnel" }, { status: 500 });
  }

  const candidates = ((data ?? []) as Array<Record<string, unknown>>)
    .map((row) => mapApplicationRowToFunnelDto(row, { includePrivateNotes: canSeeAll }))
    .filter((c): c is FunnelCandidateDto => c !== null);

  const counts = Object.fromEntries(EVALUATION_FUNNEL_STAGES.map((s) => [s, 0])) as Record<EvaluationFunnelStage, number>;
  for (const c of candidates) counts[c.stage] += 1;

  return NextResponse.json({ stages: EVALUATION_FUNNEL_STAGES, counts, canManage: staff, canEvaluate: canSeeAll, scope: canSeeAll ? "all" : "own", candidates });
}
