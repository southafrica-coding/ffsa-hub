import { NextResponse } from "next/server";
import { hubPeople } from "@/app/(admin)/operations/context";
import { planImport, readMastersheet, type RoomPerson } from "@/lib/operations/room-people";
import type { Room } from "@/lib/operations/rooms";
import { addRoomPeople, deleteRoomPeople, listAllRoomPeople, listRooms, updateRoomPerson } from "@/services/operations";
import { hospitalityGuard } from "../guard";

// POST /api/operations/rooms/import — update who lives where from the
// Housing Mastersheet's room tab, downloaded as CSV. { csv, apply: false }
// shows what would change; { csv, apply: true } does it. The Mastersheet
// wins (Gideon, 1 Dec 2026). Operations team and Hospitality only.
// The CSV is read and dropped: it is never stored or logged.
const MAX = 2_000_000;

export async function POST(request: Request) {
  const g = await hospitalityGuard();
  if ("error" in g) return g.error;

  const body = await request.json().catch(() => ({}));
  if (typeof body.csv !== "string" || body.csv.length === 0) return NextResponse.json({ error: "Choose the CSV file" }, { status: 400 });
  if (body.csv.length > MAX) return NextResponse.json({ error: "That file is too big for the room tab" }, { status: 400 });

  const sheet = readMastersheet(body.csv);
  if (sheet.length === 0) {
    return NextResponse.json(
      { error: "No rooms and names found. Download the room assignments tab (File → Download → CSV) and try again." },
      { status: 400 }
    );
  }

  const [{ data: roomRows }, { data: peopleRows, error: peopleErr }, users] = await Promise.all([
    listRooms(g.supabase),
    listAllRoomPeople(g.supabase),
    hubPeople(),
  ]);
  if (peopleErr) return NextResponse.json({ error: peopleErr.message }, { status: 500 });
  const rooms = (roomRows ?? []) as Room[];
  const plan = planImport(sheet, rooms, (peopleRows ?? []) as RoomPerson[], users);
  const code = new Map(rooms.map((r) => [r.id, r.code]));

  const summary = {
    people: plan.people,
    add: plan.add.map((a) => ({ name: a.name, room: code.get(a.roomId) ?? "?", linked: !!a.userId })),
    move: plan.move.map((m) => ({ name: m.name, from: code.get(m.fromRoomId) ?? "?", to: code.get(m.toRoomId) ?? "?" })),
    remove: plan.remove.map((r) => ({ name: r.name, room: code.get(r.roomId) ?? "?" })),
    onlyInHub: plan.onlyInHub.map((r) => ({ name: r.name, room: code.get(r.roomId) ?? "?" })),
    unknownRooms: plan.unknownRooms,
    notLinked: plan.notLinked,
  };
  if (body.apply !== true) return NextResponse.json({ success: true, applied: false, ...summary });

  // Mastersheet wins: moves, then removals, then additions.
  for (const m of plan.move) {
    const { error } = await updateRoomPerson(g.supabase, m.id, { room_id: m.toRoomId, source: "mastersheet" });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }
  for (const id of plan.claim) {
    const { error } = await updateRoomPerson(g.supabase, id, { source: "mastersheet" });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (plan.remove.length) {
    const { error } = await deleteRoomPeople(g.supabase, plan.remove.map((r) => r.id));
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (plan.add.length) {
    const { error } = await addRoomPeople(
      g.supabase,
      plan.add.map((a) => ({ room_id: a.roomId, role: "resident", user_id: a.userId, name: a.name, source: "mastersheet", created_by: g.user.id }))
    );
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json({ success: true, applied: true, ...summary });
}
