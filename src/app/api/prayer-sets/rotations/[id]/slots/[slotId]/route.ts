import { NextResponse } from "next/server";
import { handle, jsonError, readJson, requireManager } from "@/lib/prayer-sets/http";
import { isUuid, parseSlotPatch } from "@/lib/prayer-sets/validate";
import { updateSlot } from "@/services/prayer-sets-grid";

// PATCH /api/prayer-sets/rotations/[id]/slots/[slotId] — managers:
// { person_id?: uuid | null, is_open?: boolean }. No rule checks: anyone on
// the list can be put in any cell.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string; slotId: string }> }) {
  const { id, slotId } = await params;
  if (!isUuid(id) || !isUuid(slotId)) return jsonError(400, "Bad id");
  const caller = await requireManager();
  if (caller instanceof NextResponse) return caller;
  const parsed = parseSlotPatch(await readJson(request));
  if (!parsed.ok) return jsonError(400, parsed.error);
  return handle(async () => NextResponse.json({ slot: await updateSlot(caller.supabase, caller.userId, id, slotId, parsed.value) }));
}
