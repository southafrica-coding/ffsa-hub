import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { canManageFinance } from "@/lib/api-auth";
import { listApproveCandidates, previewApproveAndEmail, sendApproveAndEmail } from "@/services/approve-and-email";

// "Approve and email" for held and draft school charges (finance only).
//
// GET  ?programId=…[&includeScheduled=1]  the held / draft charges to pick from
// POST { programId, chargeIds, mode: "preview" }  read-only, one pass/fail per check
// POST { programId, chargeIds, mode: "send" }     re-checks, then approves and
//      emails one student at a time, stopping at the first failure
//
// Neither ever reads the school's billing_emails_enabled switch to decide:
// a person approving here IS the decision. Neither touches a charge on hold.
export const maxDuration = 60;

const MAX_PER_SEND = 25;

async function financeUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "Not authenticated" }, { status: 401 }) };
  if (!(await canManageFinance(supabase, user.id))) {
    return { error: NextResponse.json({ error: "Finance access required" }, { status: 403 }) };
  }
  return { user };
}

export async function GET(request: Request) {
  const auth = await financeUser();
  if (auth.error) return auth.error;
  const url = new URL(request.url);
  const programId = url.searchParams.get("programId");
  if (!programId) return NextResponse.json({ error: "programId is required" }, { status: 400 });
  try {
    const rows = await listApproveCandidates(createAdminClient(), programId, {
      includeScheduled: url.searchParams.get("includeScheduled") === "1",
    });
    return NextResponse.json({ rows });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Couldn't read the charges" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await financeUser();
  if (auth.error) return auth.error;

  const b = await request.json().catch(() => null);
  const programId = typeof b?.programId === "string" ? b.programId : null;
  const chargeIds: string[] = Array.isArray(b?.chargeIds)
    ? [...new Set<string>(b.chargeIds.filter((x: unknown): x is string => typeof x === "string" && x.length > 0))]
    : [];
  const mode = b?.mode;
  if (!programId || chargeIds.length === 0 || (mode !== "preview" && mode !== "send")) {
    return NextResponse.json({ error: "programId, chargeIds and mode (preview or send) are required" }, { status: 400 });
  }
  if (chargeIds.length > MAX_PER_SEND) {
    return NextResponse.json({ error: `Pick at most ${MAX_PER_SEND} charges at a time.` }, { status: 400 });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  try {
    if (mode === "preview") {
      return NextResponse.json(await previewApproveAndEmail(admin, { programId, chargeIds }));
    }
    const result = await sendApproveAndEmail(admin, { programId, chargeIds, actorId: auth.user.id });
    return NextResponse.json(result);
  } catch (err) {
    console.error("[approve-email] failed", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Approve and email failed" }, { status: 500 });
  }
}
