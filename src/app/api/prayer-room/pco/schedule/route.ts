import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAuthedUser } from "@/lib/api-auth";
import { accountIsActive } from "@/lib/auth/grant-scope";
import { canViewDirectory, isApprovedMember, isPrayerRoomEvaluator, isPrayerRoomStaff } from "@/lib/auth/prayer-room-access";
import { fetchFfsaPcoSchedule, type PcoServiceKey } from "@/lib/pco";

export const dynamic = "force-dynamic";

const VALID_SERVICES = new Set(["all", "prayer_room", "ministry_nights"]);

/** GET /api/prayer-room/pco/schedule?service=all|prayer_room|ministry_nights&limit=1..10&includeTeam=&includeItems= */
export async function GET(request: Request) {
  const supabase = await createClient();
  const user = await getAuthedUser(supabase);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!(await accountIsActive(supabase, user.id))) return NextResponse.json({ error: "Not authorized" }, { status: 403 });

  const [staff, member, directory, evaluator] = await Promise.all([
    isPrayerRoomStaff(supabase, user.id),
    isApprovedMember(supabase, user.id),
    canViewDirectory(supabase, user.id),
    isPrayerRoomEvaluator(supabase, user.id),
  ]);
  if (!staff && !member && !directory && !evaluator) {
    return NextResponse.json({ error: "You do not have access to the Planning Center schedule view" }, { status: 403 });
  }

  const url = new URL(request.url);
  const serviceParam = url.searchParams.get("service") ?? "all";
  if (!VALID_SERVICES.has(serviceParam)) {
    return NextResponse.json({ error: "service must be all, prayer_room, or ministry_nights" }, { status: 400 });
  }
  const limitParam = url.searchParams.get("limit");
  const limitPerService = limitParam === null ? 5 : Number(limitParam);
  if (!Number.isInteger(limitPerService) || limitPerService < 1 || limitPerService > 10) {
    return NextResponse.json({ error: "limit must be an integer between 1 and 10" }, { status: 400 });
  }

  const services: PcoServiceKey[] = serviceParam === "all" ? ["prayer_room", "ministry_nights"] : [serviceParam as PcoServiceKey];
  const schedule = await fetchFfsaPcoSchedule({
    services,
    limitPerService,
    includeTeam: url.searchParams.get("includeTeam") !== "false",
    includeItems: url.searchParams.get("includeItems") !== "false",
  });
  return NextResponse.json(schedule);
}
