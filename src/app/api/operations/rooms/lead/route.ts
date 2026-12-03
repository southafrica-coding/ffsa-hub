import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { setHospitalityLead } from "@/services/operations";
import { UUID } from "../guard";

// PATCH /api/operations/rooms/lead — the Hospitality person who oversees
// all the base buildings (465): told about room messages Slack couldn't
// deliver, for every room without its own person in charge. Admins only
// (ops_settings is changed by admins: RLS, 439/443).
export async function PATCH(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const userId = body.user_id === null || body.user_id === "" ? null : body.user_id;
  if (userId !== null && (typeof userId !== "string" || !UUID.test(userId))) return NextResponse.json({ error: "Bad person" }, { status: 400 });

  const { data, error } = await setHospitalityLead(supabase, userId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data?.length) return NextResponse.json({ error: "Only admins can change this" }, { status: 403 });
  return NextResponse.json({ success: true });
}
