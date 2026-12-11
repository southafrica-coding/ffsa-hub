import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { handle, jsonError, requireManager } from "@/lib/prayer-sets/http";
import { isUuid } from "@/lib/prayer-sets/validate";
import { runPrayerSetReminders } from "@/services/prayer-sets-reminders";

export const maxDuration = 60;

// POST /api/prayer-sets/rotations/[id]/remind — managers: remind everyone on
// this rotation who hasn't answered, now (once per person per day). Sends
// nothing unless PRAYER_SET_REMINDERS_ENABLED=1 and the rotation's gate is on.
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError(400, "Bad rotation id");
  const caller = await requireManager();
  if (caller instanceof NextResponse) return caller;
  return handle(async () => {
    // The caller's client proves the rotation exists and they can see it.
    const { data: rotation } = await caller.supabase.from("prayer_set_rotations").select("id").eq("id", id).maybeSingle();
    if (!rotation) return jsonError(404, "Rotation not found");
    const result = await runPrayerSetReminders(createAdminClient(), { rotationId: id, mode: "manual" });
    return NextResponse.json(result);
  });
}
