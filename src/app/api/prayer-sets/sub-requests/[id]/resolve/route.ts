import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCaller, handle, isPrayerSetManager, jsonError, readJson } from "@/lib/prayer-sets/http";
import { isUuid } from "@/lib/prayer-sets/validate";
import { resolveSubRequest } from "@/services/prayer-sets-sub-requests";

// POST /api/prayer-sets/sub-requests/[id]/resolve
//   { action: 'fill', person_id? }  managers: put the sub (or the claimant) on the cell, mark filled
//   { action: 'cancel' }            the requester (while open) or a manager
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError(400, "Bad request id");
  const caller = await getCaller();
  if (caller instanceof NextResponse) return caller;
  const body = (await readJson(request)) as { action?: unknown; person_id?: unknown } | undefined;
  if (body?.action !== "fill" && body?.action !== "cancel") return jsonError(400, "action must be fill or cancel");
  if (body.person_id !== undefined && body.person_id !== null && !isUuid(body.person_id)) return jsonError(400, "Bad person_id");
  return handle(async () => {
    const isManager = await isPrayerSetManager(caller.supabase);
    const out = await resolveSubRequest(caller.supabase, createAdminClient(), {
      userId: caller.userId,
      isManager,
      requestId: id,
      action: body.action as "fill" | "cancel",
      personId: (body.person_id as string | null | undefined) ?? null,
    });
    return NextResponse.json(out);
  });
}
