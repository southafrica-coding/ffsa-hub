import { NextResponse } from "next/server";
import { bad, fleetAuth, isUuid, logTime, readJson } from "@/lib/fleet/api";
import { loadFleet } from "@/lib/fleet/load";
import { logEntry } from "@/lib/fleet/point-log";
import { checklistIndex, todayInSA } from "@/lib/fleet/rules";
import { isMissing444, logFleetPoint } from "@/services/fleet";

// POST /api/vehicles/fleet/vehicles/[id]/points — "Log a result" on one point of a vehicle's
// Condition tab (Gideon, 30 Nov 2026). Body: { itemId, result, value?, note, date, by,
// photos?, mins? }. The point takes the result (until the next inspection that checks it)
// and the log is kept for History, in one transaction (444). Not an inspection: the weekly
// and monthly checks are unchanged. A 500 says what didn't happen, not the database's own
// message (Jack's review of #723); the detail goes to the server log.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await fleetAuth("manage");
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return bad("Unknown vehicle");
  const b = await readJson<Record<string, unknown>>(request);
  const itemId = String(b?.itemId || "");
  if (!itemId || itemId.length > 60) return bad("Unknown point");

  const today = todayInSA();
  const { F } = await loadFleet(auth.supabase, today);
  const v = F.vehicles.find((x) => x.id === id);
  if (!v) return bad("Unknown vehicle", 404);
  const item = checklistIndex(F.checklist)[itemId];
  const prev = (v.condition || {})[itemId];

  const r = logEntry(
    prev,
    item,
    {
      itemId,
      result: typeof b?.result === "string" ? b.result : null,
      value: b?.value,
      note: typeof b?.note === "string" ? b.note : "",
      date: String(b?.date || ""),
      by: typeof b?.by === "string" ? b.by : "",
      photos: b?.photos,
    },
    today,
    auth.user.id
  );
  if ("error" in r) return bad(r.error);

  const e = r.entry;
  const { error } = await logFleetPoint(auth.supabase, {
    vehicleId: id,
    itemId,
    point: (e.t || itemId).slice(0, 200),
    result: e.s!,
    value: r.value,
    note: e.n || "",
    photos: e.p || [],
    checkedOn: e.d!,
    by: e.l!.by,
    was: e.l!.was,
    entry: e as unknown as Record<string, unknown>,
  });
  if (error) {
    console.error("[fleet] Log a result failed:", error.message);
    if (isMissing444(error))
      return NextResponse.json({ error: "Logging a result isn’t switched on yet: it needs migration 444. Nothing was changed." }, { status: 503 });
    return NextResponse.json({ error: "Couldn’t save it. Nothing was changed: try again." }, { status: 500 });
  }
  await logTime(auth.supabase, auth.user.id, { kind: "admin", vehicleId: id, mins: Math.min(15, Number(b?.mins) || 1) });
  return NextResponse.json({ success: true, message: "Saved." });
}
