import { NextResponse } from "next/server";
import { addRoomNote, getRoom } from "@/services/operations";
import { UUID, hospitalityGuard } from "../../guard";

// POST /api/operations/rooms/[id]/notes — add a dated note to a room's log
// ("Painted 3 Dec", "Window sticks"). Notes are never edited afterwards.
// Operations team and Hospitality.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await hospitalityGuard();
  if ("error" in g) return g.error;
  if (!UUID.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const body = await request.json().catch(() => ({}));
  const text = typeof body.body === "string" ? body.body.trim() : "";
  if (text.length < 1 || text.length > 2000) return NextResponse.json({ error: "Write a note (up to 2000 characters)" }, { status: 400 });

  const { data: room } = await getRoom(g.supabase, id);
  if (!room) return NextResponse.json({ error: "That room isn't on the base map" }, { status: 404 });

  const { error } = await addRoomNote(g.supabase, { room_id: id, body: text, author_user_id: g.user.id, author_name: g.name });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}
