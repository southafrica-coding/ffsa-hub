import { NextResponse } from "next/server";
import { handle, jsonError, readJson, requireManager } from "@/lib/prayer-sets/http";
import { isUuid, parseRotationPatch } from "@/lib/prayer-sets/validate";
import { getRotation, listDates, updateRotation } from "@/services/prayer-sets-rotations";

// GET /api/prayer-sets/rotations/[id] — managers: the rotation and its dates.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError(400, "Bad rotation id");
  const caller = await requireManager();
  if (caller instanceof NextResponse) return caller;
  return handle(async () => {
    const [rotation, dates] = await Promise.all([getRotation(caller.supabase, id), listDates(caller.supabase, id)]);
    return NextResponse.json({ rotation, dates });
  });
}

// PATCH /api/prayer-sets/rotations/[id] — managers: name, dates, form window,
// reminder days, status, gate_enabled. Moving to availability_open seeds a
// pending availability row for every eligible person.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError(400, "Bad rotation id");
  const caller = await requireManager();
  if (caller instanceof NextResponse) return caller;
  const parsed = parseRotationPatch(await readJson(request));
  if (!parsed.ok) return jsonError(400, parsed.error);
  return handle(async () => NextResponse.json(await updateRotation(caller.supabase, id, parsed.value, caller.userId)));
}
