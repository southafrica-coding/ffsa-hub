import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isOpsTeam } from "@/lib/operations/access";
import { matchRoom, type Room } from "@/lib/operations/rooms";
import { listRooms, listUnlinkedBaseItems, setItemRoom } from "@/services/operations";

// POST /api/operations/rooms/link — match requests that have no room yet to
// a room, from what was typed in "where". Only clear matches are linked
// ("Room f6" → F6); anything unclear stays under "Somewhere else" to be
// picked by hand on the request's page. Operations team only. Not logged
// per item: nothing about the request itself changes.
export async function POST() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!(await isOpsTeam(supabase, user.id))) return NextResponse.json({ error: "Operations team only" }, { status: 403 });

  const [{ data: rooms, error: roomsErr }, { data: items, error: itemsErr }] = await Promise.all([
    listRooms(supabase),
    listUnlinkedBaseItems(supabase),
  ]);
  if (roomsErr || itemsErr) return NextResponse.json({ error: (roomsErr ?? itemsErr).message }, { status: 500 });

  let linked = 0;
  let left = 0;
  for (const i of (items ?? []) as { id: string; location: string | null }[]) {
    const roomId = matchRoom(i.location, (rooms ?? []) as Room[]);
    if (!roomId) {
      left += 1;
      continue;
    }
    const { error } = await setItemRoom(supabase, i.id, roomId);
    if (error) return NextResponse.json({ error: error.message, linked }, { status: 500 });
    linked += 1;
  }
  return NextResponse.json({ success: true, linked, left });
}
