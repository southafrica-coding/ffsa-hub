import { NextResponse } from "next/server";
import { getCaller } from "@/lib/prayer-sets/http";
import { pendingAvailability } from "@/services/prayer-sets-availability";

// GET /api/prayer-sets/availability/pending — the availability gate.
// { pending: [{ rotation_id, rotation_name, start_date, end_date, form_opens_at, form_closes_at }] }
// for the signed-in caller only (517's prayer_set_pending_availability()).
// Fails OPEN: any error, including the tables not being migrated yet, is
// { pending: [] }, so the gate can never lock anyone out.
export async function GET() {
  try {
    const caller = await getCaller();
    if (caller instanceof NextResponse) return caller;
    return NextResponse.json({ pending: await pendingAvailability(caller.supabase) });
  } catch {
    return NextResponse.json({ pending: [] });
  }
}
