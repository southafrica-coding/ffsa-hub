import { NextResponse } from "next/server";
import { handle, jsonError, readJson, requireManager } from "@/lib/prayer-sets/http";
import { isUuid, parseAvailabilityFields, parseManagerSource } from "@/lib/prayer-sets/validate";
import { managerSetAvailability } from "@/services/prayer-sets-availability";
import { positionIdSet } from "@/services/prayer-sets-people";

// PUT /api/prayer-sets/rotations/[id]/availability/[personId] — managers
// record or override someone's answer (e.g. one given on Slack).
// { source: 'slack' | 'manual' | 'jaden_override', ...availability fields }
export async function PUT(request: Request, { params }: { params: Promise<{ id: string; personId: string }> }) {
  const { id, personId } = await params;
  if (!isUuid(id) || !isUuid(personId)) return jsonError(400, "Bad id");
  const caller = await requireManager();
  if (caller instanceof NextResponse) return caller;
  return handle(async () => {
    const body = await readJson(request);
    const source = parseManagerSource((body as { source?: unknown } | undefined)?.source);
    if (!source.ok) return jsonError(400, source.error);
    const parsed = parseAvailabilityFields(body, await positionIdSet(caller.supabase));
    if (!parsed.ok) return jsonError(400, parsed.error);
    const availability = await managerSetAvailability(caller.supabase, caller.userId, id, personId, source.value, parsed.value);
    return NextResponse.json({ availability });
  });
}
