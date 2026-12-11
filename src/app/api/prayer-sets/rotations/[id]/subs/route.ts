import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCaller, handle, isPrayerSetManager, jsonError } from "@/lib/prayer-sets/http";
import { isIsoDate } from "@/lib/prayer-sets/dates";
import { isUuid } from "@/lib/prayer-sets/validate";
import { loadRotationContext, memberSafeCandidate, subCandidates } from "@/services/prayer-sets-grid";

// GET /api/prayer-sets/rotations/[id]/subs?date=YYYY-MM-DD&position=<position_id>
// → { candidates }: eligible, said they can serve, free that weekday, cleared
// for the position, not away, not already on a set that date.
//
// Managers get the full detail (level, qualification, offered position…).
// A listed member (on prayer_set_people) may look too, but only for a FINAL
// rotation and only sees names — never levels, availability or carry_over_notes.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError(400, "Bad rotation id");
  const url = new URL(request.url);
  const date = url.searchParams.get("date") ?? "";
  const position = url.searchParams.get("position") ?? "";
  if (!isIsoDate(date)) return jsonError(400, "date must be YYYY-MM-DD");
  if (!/^[a-z][a-z0-9_]{0,39}$/.test(position)) return jsonError(400, "position is required");
  const caller = await getCaller();
  if (caller instanceof NextResponse) return caller;

  return handle(async () => {
    if (await isPrayerSetManager(caller.supabase)) {
      const ctx = await loadRotationContext(caller.supabase, id);
      return NextResponse.json({ candidates: subCandidates(ctx, date, position) });
    }
    // Member: must be on the list; rotation must be final. Read past RLS
    // (members can't see others' availability) and return names only.
    const { data: me } = await caller.supabase
      .from("prayer_set_people")
      .select("id")
      .eq("user_id", caller.userId)
      .maybeSingle();
    if (!me) return jsonError(403, "Not authorized");
    const admin = createAdminClient();
    const ctx = await loadRotationContext(admin, id);
    if (ctx.rotation.status !== "final") return jsonError(404, "Rotation not found");
    return NextResponse.json({ candidates: subCandidates(ctx, date, position).map(memberSafeCandidate) });
  });
}
