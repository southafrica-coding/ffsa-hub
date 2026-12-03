import { NextResponse } from "next/server";
import { deleteRoomPeople, updateRoomPerson } from "@/services/operations";
import { DATE, UUID, hospitalityGuard } from "../../guard";

// PATCH /api/operations/rooms/people/[personId] — moving-in and leaving dates.
// DELETE — they no longer live there. Someone who came from the Mastersheet
// comes back with the next upload unless the sheet changes too (it wins).
// Operations team and Hospitality only.
export async function PATCH(request: Request, { params }: { params: Promise<{ personId: string }> }) {
  const { personId } = await params;
  const g = await hospitalityGuard();
  if ("error" in g) return g.error;
  if (!UUID.test(personId)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const body = await request.json().catch(() => ({}));
  const patch: { from_on?: string | null; to_on?: string | null } = {};
  for (const k of ["from_on", "to_on"] as const) {
    if (body[k] === undefined) continue;
    if (body[k] !== null && body[k] !== "" && !(typeof body[k] === "string" && DATE.test(body[k]))) {
      return NextResponse.json({ error: "Bad date" }, { status: 400 });
    }
    patch[k] = body[k] || null;
  }
  if (patch.from_on && patch.to_on && patch.to_on < patch.from_on) {
    return NextResponse.json({ error: "The leaving date is before the moving-in date" }, { status: 400 });
  }
  const { error } = await updateRoomPerson(g.supabase, personId, patch);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ personId: string }> }) {
  const { personId } = await params;
  const g = await hospitalityGuard();
  if ("error" in g) return g.error;
  if (!UUID.test(personId)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { error } = await deleteRoomPeople(g.supabase, [personId]);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}
