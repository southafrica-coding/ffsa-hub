import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isOpsTeam } from "@/lib/operations/access";
import { displayName } from "@/lib/operations/change";
import { addUpdates, getItem, getRoom, getUserBrief, setItemRoom } from "@/services/operations";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// PATCH /api/operations/items/[id]/room — put an item in a room on the base
// map, or take it out ("Somewhere else"). Operations team only; logged.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!(await isOpsTeam(supabase, user.id))) return NextResponse.json({ error: "Operations team only" }, { status: 403 });

  const body = await request.json().catch(() => ({}));
  const roomId = body.room_id === null || body.room_id === "" ? null : body.room_id;
  if (roomId !== null && (typeof roomId !== "string" || !UUID.test(roomId))) {
    return NextResponse.json({ error: "Bad room" }, { status: 400 });
  }
  if (!UUID.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const [{ data: item }, room] = await Promise.all([
    getItem(supabase, id),
    roomId ? getRoom(supabase, roomId).then((r: { data: { id: string; code: string } | null }) => r.data) : Promise.resolve(null),
  ]);
  if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (roomId && !room) return NextResponse.json({ error: "That room isn't on the base map" }, { status: 400 });
  if ((item.room_id ?? null) === roomId) return NextResponse.json({ success: true });

  const { error } = await setItemRoom(supabase, id, roomId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const { data: me } = await getUserBrief(supabase, user.id);
  await addUpdates(supabase, [
    {
      item_id: id,
      author_user_id: user.id,
      author_name: displayName(me),
      kind: "note",
      note: room ? `Put it in ${room.code} on the base map.` : "Took it off the base map (somewhere else).",
      via: "hub",
    },
  ]);
  return NextResponse.json({ success: true });
}
