import { NextResponse } from "next/server";
import { handle, jsonError, requireManager } from "@/lib/prayer-sets/http";
import { isUuid } from "@/lib/prayer-sets/validate";
import { getGrid } from "@/services/prayer-sets-grid";

// GET /api/prayer-sets/rotations/[id]/grid — managers: the rotation builder.
// { rotation, dates, positions, slots, optionsBySlotId }. Each cell's options
// are eligible people who said they can serve, are free that weekday, are
// not away that date and are cleared for the position — informational only.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError(400, "Bad rotation id");
  const caller = await requireManager();
  if (caller instanceof NextResponse) return caller;
  return handle(async () => NextResponse.json(await getGrid(caller.supabase, id)));
}
