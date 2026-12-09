import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { canManageFinance } from "@/lib/api-auth";
import { setChargeHold } from "@/services/approve-and-email";

// POST { programId, chargeIds, hold: true | false, reason? }  (finance only)
//
// Put charges on hold so no billing path invoices, approves or emails them,
// or lift the hold. Audited per charge, ids only.
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!(await canManageFinance(supabase, user.id))) {
    return NextResponse.json({ error: "Finance access required" }, { status: 403 });
  }

  const b = await request.json().catch(() => null);
  const programId = typeof b?.programId === "string" ? b.programId : null;
  const chargeIds: string[] = Array.isArray(b?.chargeIds)
    ? b.chargeIds.filter((x: unknown): x is string => typeof x === "string" && x.length > 0)
    : [];
  if (!programId || chargeIds.length === 0 || typeof b?.hold !== "boolean") {
    return NextResponse.json({ error: "programId, chargeIds and hold are required" }, { status: 400 });
  }
  try {
    const res = await setChargeHold(createAdminClient(), {
      programId,
      chargeIds,
      hold: b.hold,
      reason: typeof b.reason === "string" ? b.reason : null,
      actorId: user.id,
    });
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Couldn't change the hold" }, { status: 500 });
  }
}
