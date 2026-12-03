import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isOpsTeam } from "@/lib/operations/access";
import { isAreaKey } from "@/lib/operations/areas";
import { applyChange, displayName } from "@/lib/operations/change";
import { rateRequest } from "@/lib/operations/maintenance-urgency";
import { addUpdates, createItem, getRoom, getUserBrief } from "@/services/operations";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// POST /api/operations/items — add an item (operations team only).
// From the meeting page `via: "meeting"`; it can carry an owner and a date,
// and the owner is told straight away.
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!(await isOpsTeam(supabase, user.id))) {
    return NextResponse.json({ error: "Operations team only" }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const via = body.via === "meeting" ? "meeting" : "hub";
  if (!isAreaKey(body.area) || title.length < 2 || title.length > 200) {
    return NextResponse.json({ error: "An area and a title (2–200 characters) are needed" }, { status: 400 });
  }
  const dueOn = typeof body.due_on === "string" && body.due_on ? body.due_on : null;
  if (dueOn && !/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) return NextResponse.json({ error: "Bad date" }, { status: 400 });
  const ownerUserId = typeof body.owner_user_id === "string" && body.owner_user_id ? body.owner_user_id : null;
  const str = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

  // A room from the base map (a "needs fixing" note on a room's page). Its
  // code fills in "where" when nothing else was written.
  let roomId: string | null = null;
  let roomCode: string | null = null;
  if (body.room_id !== undefined && body.room_id !== null && body.room_id !== "") {
    if (typeof body.room_id !== "string" || !UUID.test(body.room_id)) return NextResponse.json({ error: "Bad room" }, { status: 400 });
    const { data: room } = await getRoom(supabase, body.room_id);
    if (!room) return NextResponse.json({ error: "That room isn't on the base map" }, { status: 400 });
    roomId = room.id;
    roomCode = room.code;
  }

  const details = str(body.details, 4000);
  const location = str(body.location, 120) ?? roomCode;
  // The Hub rates every maintenance request (Gideon, 1 Dec), the ones typed
  // in here too: his rules, then Claude when that's on, then This week.
  const rating = body.area === "maintenance" ? await rateRequest([title, details].filter(Boolean).join("\n"), location) : null;

  const { data, error } = await createItem(supabase, {
    area: body.area,
    title,
    details,
    location,
    room_id: roomId,
    ...(rating ? { urgency: rating.urgency, urgency_reason: rating.reason, urgency_source: rating.source } : {}),
    source: via,
    created_by: user.id,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const { data: me } = await getUserBrief(supabase, user.id);
  const actor = { userId: user.id, name: displayName(me) };
  await addUpdates(supabase, [{ item_id: data.id, author_user_id: user.id, author_name: actor.name, kind: "created", via }]);

  // Owner and date go through applyChange so the log and the DM match an edit.
  if (ownerUserId || dueOn) {
    const res = await applyChange(supabase, {
      itemId: data.id,
      ownerUserId: ownerUserId ?? undefined,
      dueOn: dueOn ?? undefined,
      actor,
      via,
    });
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  }
  return NextResponse.json({ success: true, id: data.id });
}
