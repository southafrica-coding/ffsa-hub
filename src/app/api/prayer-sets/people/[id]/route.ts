import { NextResponse } from "next/server";
import { handle, jsonError, readJson, requireManager } from "@/lib/prayer-sets/http";
import { isUuid, parsePersonFields } from "@/lib/prayer-sets/validate";
import { positionIdSet, updatePerson } from "@/services/prayer-sets-people";

// PATCH /api/prayer-sets/people/[id] — managers: level, cleared_positions,
// carry_over_notes, eligible, in_pco, current_team, user_id (and name/email/PCO id).
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError(400, "Bad person id");
  const caller = await requireManager();
  if (caller instanceof NextResponse) return caller;
  return handle(async () => {
    const parsed = parsePersonFields(await readJson(request), await positionIdSet(caller.supabase), { requireName: false });
    if (!parsed.ok) return jsonError(400, parsed.error);
    return NextResponse.json({ person: await updatePerson(caller.supabase, id, parsed.value) });
  });
}
