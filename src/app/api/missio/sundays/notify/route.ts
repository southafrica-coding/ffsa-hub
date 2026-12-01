import { NextResponse } from "next/server";
import { accountIsActive } from "@/lib/auth/grant-scope";
import { MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";
import {
  MISSIO_NOTIFY_BOARD_ROLES,
  NotifyBoardError,
  loadNotifyBoard,
  parseBoardPlanId,
} from "@/lib/missio/pco-notify/board";

// GET /api/missio/sundays/notify?plan=<pcoPlanId>
//
// The WhatsApp scheduling-request board: per PCO assignment on upcoming
// Missio plans, PCO's status, our request, the volunteer's tap and the write
// back. Active Missio pastors and team leaders only (has_org_role,
// users.is_active, then 461's RLS on the caller's own client). Read-only, never cached.

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const access = await requireOrgRole(MISSIO_SLUG, MISSIO_NOTIFY_BOARD_ROLES);
  if ("response" in access) return access.response;
  // has_org_role skips users.is_active; a deactivated leader gets 403, not an RLS-empty board.
  if (!(await accountIsActive(access.supabase, access.user.id))) {
    return NextResponse.json({ error: "Not authorized", code: "forbidden" }, { status: 403, headers: NO_STORE });
  }
  const plan = parseBoardPlanId(new URL(request.url).searchParams.get("plan"));
  if (!plan.ok) {
    return NextResponse.json({ error: "Invalid plan.", code: "invalid_input" }, { status: 400, headers: NO_STORE });
  }
  try {
    const board = await loadNotifyBoard(access.supabase, access.orgId, { planId: plan.planId });
    return NextResponse.json(board, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof NotifyBoardError) {
      return NextResponse.json({ error: "Something went wrong.", code: "server_error" }, { status: 500, headers: NO_STORE });
    }
    throw error;
  }
}
