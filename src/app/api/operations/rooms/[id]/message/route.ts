import { NextResponse } from "next/server";
import { sendRoomMessage } from "@/lib/operations/room-send";
import { UUID, hospitalityGuard } from "../../guard";

// POST /api/operations/rooms/[id]/message — send a message to everyone in
// a room (or a kitchen's parents and everyone who eats there), each on
// their own, on Slack. Only from the Send button. Operations and Hospitality.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await hospitalityGuard();
  if ("error" in g) return g.error;
  if (!UUID.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const body = await request.json().catch(() => ({}));
  if (typeof body.body !== "string") return NextResponse.json({ error: "Write a message" }, { status: 400 });

  const result = await sendRoomMessage(g.supabase, { roomId: id, body: body.body, actor: { userId: g.user.id, name: g.name } });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ success: true, sent: result.sent, unreached: result.unreached, told: result.told });
}
