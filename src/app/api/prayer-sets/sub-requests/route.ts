import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCaller, handle, isPrayerSetManager, jsonError, readJson } from "@/lib/prayer-sets/http";
import { SUB_REQUEST_STATUSES } from "@/lib/prayer-sets/constants";
import { isUuid } from "@/lib/prayer-sets/validate";
import { createSubRequest, listSubRequests } from "@/services/prayer-sets-sub-requests";

// GET /api/prayer-sets/sub-requests[?rotation_id=&status=] — managers see all;
// listed members see what 518's RLS gives them (final rotations, their own)
// plus `can_claim` for the open ones they could cover.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const rotationId = url.searchParams.get("rotation_id");
  const status = url.searchParams.get("status");
  if (rotationId && !isUuid(rotationId)) return jsonError(400, "Bad rotation_id");
  if (status && !(SUB_REQUEST_STATUSES as readonly string[]).includes(status)) return jsonError(400, "Bad status");
  const caller = await getCaller();
  if (caller instanceof NextResponse) return caller;
  return handle(async () => {
    const isManager = await isPrayerSetManager(caller.supabase);
    const requests = await listSubRequests(caller.supabase, createAdminClient(), {
      userId: caller.userId,
      isManager,
      rotationId,
      status,
    });
    return NextResponse.json({ requests });
  });
}

// POST /api/prayer-sets/sub-requests { slot_id, reason? } — ask for a sub for
// your own cell on a final rotation (managers: any assigned cell). Jaden gets
// a Slack DM.
export async function POST(request: Request) {
  const caller = await getCaller();
  if (caller instanceof NextResponse) return caller;
  const body = (await readJson(request)) as { slot_id?: unknown; reason?: unknown } | undefined;
  if (!isUuid(body?.slot_id)) return jsonError(400, "slot_id is required");
  const reason = typeof body?.reason === "string" && body.reason.trim() ? body.reason.trim() : null;
  if (reason && reason.length > 2000) return jsonError(400, "reason is too long (max 2000)");
  return handle(async () => {
    const isManager = await isPrayerSetManager(caller.supabase);
    const out = await createSubRequest(caller.supabase, createAdminClient(), {
      userId: caller.userId,
      isManager,
      slotId: body!.slot_id as string,
      reason,
    });
    return NextResponse.json(out, { status: 201 });
  });
}
