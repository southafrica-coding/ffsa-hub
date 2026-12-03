import { NextResponse } from "next/server";
import { setRoomInCharge } from "@/services/operations";
import { UUID, hospitalityGuard } from "../guard";

// PATCH /api/operations/rooms/[id] — the Hospitality person in charge of
// this space (mostly shared spaces: kitchens, laundries, halls). Empty =
// the person over all the base buildings. Operations team and Hospitality.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const g = await hospitalityGuard();
  if ("error" in g) return g.error;
  if (!UUID.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const body = await request.json().catch(() => ({}));
  const userId = body.in_charge_user_id === null || body.in_charge_user_id === "" ? null : body.in_charge_user_id;
  if (userId !== null && (typeof userId !== "string" || !UUID.test(userId))) return NextResponse.json({ error: "Bad person" }, { status: 400 });

  const { error } = await setRoomInCharge(g.supabase, id, userId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}
