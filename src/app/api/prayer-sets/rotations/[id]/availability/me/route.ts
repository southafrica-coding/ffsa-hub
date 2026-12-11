import { NextResponse } from "next/server";
import { getCaller, handle, jsonError, readJson } from "@/lib/prayer-sets/http";
import { isUuid, parseAvailabilityFields } from "@/lib/prayer-sets/validate";
import { getMyAvailability, submitMyAvailability } from "@/services/prayer-sets-availability";
import { positionIdSet } from "@/services/prayer-sets-people";

// Member-facing: the caller's OWN availability form. Never returns
// carry_over_notes (member-safe columns only; RLS limits rows to their own).

// GET /api/prayer-sets/rotations/[id]/availability/me
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError(400, "Bad rotation id");
  const caller = await getCaller();
  if (caller instanceof NextResponse) return caller;
  return handle(async () => NextResponse.json(await getMyAvailability(caller.supabase, caller.userId, id)));
}

// PUT /api/prayer-sets/rotations/[id]/availability/me
// { can_serve, current_team, available_days, positions, away_note,
//   away_ranges: [{ from, to }], frequency, occasional_mondays,
//   commitment_accepted, concerns }
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError(400, "Bad rotation id");
  const caller = await getCaller();
  if (caller instanceof NextResponse) return caller;
  return handle(async () => {
    const parsed = parseAvailabilityFields(await readJson(request), await positionIdSet(caller.supabase));
    if (!parsed.ok) return jsonError(400, parsed.error);
    const availability = await submitMyAvailability(caller.supabase, caller.userId, id, parsed.value);
    return NextResponse.json({ availability });
  });
}
