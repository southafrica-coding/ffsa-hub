import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCaller, handle, isPrayerSetManager, jsonError, readJson } from "@/lib/prayer-sets/http";
import { isUuid } from "@/lib/prayer-sets/validate";
import { claimSubRequest } from "@/services/prayer-sets-sub-requests";

// POST /api/prayer-sets/sub-requests/[id]/claim — claim an open request as
// yourself (you must be someone the sub finder would offer). Managers may
// claim on someone's behalf with { person_id }. Jaden gets a Slack DM.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError(400, "Bad request id");
  const caller = await getCaller();
  if (caller instanceof NextResponse) return caller;
  const body = (await readJson(request)) as { person_id?: unknown } | undefined;
  if (body?.person_id !== undefined && body.person_id !== null && !isUuid(body.person_id)) return jsonError(400, "Bad person_id");
  return handle(async () => {
    const isManager = await isPrayerSetManager(caller.supabase);
    const out = await claimSubRequest(caller.supabase, createAdminClient(), {
      userId: caller.userId,
      isManager,
      requestId: id,
      personId: (body?.person_id as string | null | undefined) ?? null,
    });
    return NextResponse.json(out);
  });
}
