import { NextResponse } from "next/server";
import { handle, jsonError, readJson, requireManager } from "@/lib/prayer-sets/http";
import { parseRotationCreate } from "@/lib/prayer-sets/validate";
import { createRotation, listRotations } from "@/services/prayer-sets-rotations";

// GET /api/prayer-sets/rotations — managers.
export async function GET() {
  const caller = await requireManager();
  if (caller instanceof NextResponse) return caller;
  return handle(async () => NextResponse.json({ rotations: await listRotations(caller.supabase) }));
}

// POST /api/prayer-sets/rotations — managers. Creates the rotation (status
// draft, gate_enabled false unless sent), its set dates (Tue–Fri; `dates` to
// give them exactly, or start→end minus `skip_dates`) and an empty grid.
// Thursday cells are worship leader, vocals and keys only.
export async function POST(request: Request) {
  const caller = await requireManager();
  if (caller instanceof NextResponse) return caller;
  const parsed = parseRotationCreate(await readJson(request));
  if (!parsed.ok) return jsonError(400, parsed.error);
  return handle(async () =>
    NextResponse.json(await createRotation(caller.supabase, parsed.value, caller.userId), { status: 201 })
  );
}
