import { NextResponse } from "next/server";
import { addRoomPeople, getRoom } from "@/services/operations";
import { DATE, UUID, hospitalityGuard } from "../../guard";

// POST /api/operations/rooms/[id]/people — say someone lives in a room (or
// is a kitchen parent on a kitchen). A Hub account where there is one, so a
// room message can reach them; a name alone for someone without one.
// Operations team and Hospitality only.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await hospitalityGuard();
  if ("error" in g) return g.error;
  if (!UUID.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const body = await request.json().catch(() => ({}));
  const role = body.role === "kitchen_parent" ? "kitchen_parent" : "resident";
  const userId = typeof body.user_id === "string" && UUID.test(body.user_id) ? body.user_id : null;
  const name = typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ").slice(0, 120) : "";
  const fromOn = typeof body.from_on === "string" && DATE.test(body.from_on) ? body.from_on : null;
  const toOn = typeof body.to_on === "string" && DATE.test(body.to_on) ? body.to_on : null;
  if (!userId && !name) return NextResponse.json({ error: "Pick someone, or type their name" }, { status: 400 });
  if (fromOn && toOn && toOn < fromOn) return NextResponse.json({ error: "The leaving date is before the moving-in date" }, { status: 400 });

  const { data: room } = await getRoom(g.supabase, id);
  if (!room) return NextResponse.json({ error: "That room isn't on the base map" }, { status: 404 });
  if (role === "kitchen_parent" && room.kind !== "kitchen") return NextResponse.json({ error: "Kitchen parents go on a kitchen" }, { status: 400 });

  // The name shown is the one the person picking saw; the account decides who gets the message.
  const { data, error } = await addRoomPeople(g.supabase, [
    { room_id: id, role, user_id: userId, name: name || "Someone", from_on: fromOn, to_on: toOn, source: "hub", created_by: g.user.id },
  ]);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true, id: data?.[0]?.id ?? null });
}
