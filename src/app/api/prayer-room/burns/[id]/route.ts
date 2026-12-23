import { NextResponse } from "next/server";
import {
  generateBurnSlotWindows,
  isPrayerBurnStatus,
  mapBurnRowToDto,
  mapSlotRowToDto,
  MAX_SLOT_MINUTES,
  MIN_SLOT_MINUTES,
  summarizeBurnSlots,
  type PrayerBurnRow,
  type PrayerBurnSlotRow,
} from "@/lib/prayer-burn";
import { BURN_COLUMNS, SLOT_COLUMNS, UUID_RE, dbError, loadUserNameMap, readJsonObject, requireBurnAuth } from "../_lib";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  const auth = await requireBurnAuth();
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Prayer burn not found" }, { status: 404 });

  const { data: burn, error } = await auth.ctx.admin.from("prayer_burns").select(BURN_COLUMNS).eq("id", id).maybeSingle();
  if (error) return dbError(error, "Could not load prayer burn");
  if (!burn || (!auth.ctx.isManager && (burn.status === "draft" || burn.status === "cancelled"))) {
    return NextResponse.json({ error: "Prayer burn not found" }, { status: 404 });
  }

  const { data: slots, error: slotErr } = await auth.ctx.admin
    .from("prayer_burn_slots").select(SLOT_COLUMNS).eq("burn_id", id).order("starts_at", { ascending: true });
  if (slotErr) return dbError(slotErr, "Could not load watch slots");

  const slotRows = (slots ?? []) as PrayerBurnSlotRow[];
  const names = await loadUserNameMap(auth.ctx.admin, slotRows.flatMap((s) => [s.worship_leader_id, s.intercessor_id]));
  return NextResponse.json({
    canManage: auth.ctx.isManager,
    burn: mapBurnRowToDto(burn as PrayerBurnRow, summarizeBurnSlots(slotRows)),
    slots: slotRows.map((s) => mapSlotRowToDto(s, names)),
  });
}

/** PATCH updates title/status/schedule. Changing the schedule rebuilds slots, and is refused (409) once any seat is claimed. */
export async function PATCH(request: Request, { params }: Ctx) {
  const auth = await requireBurnAuth({ managersOnly: true });
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Prayer burn not found" }, { status: 404 });

  const body = await readJsonObject(request);
  if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

  const { data: existing, error: loadErr } = await auth.ctx.admin
    .from("prayer_burns").select(BURN_COLUMNS).eq("id", id).maybeSingle();
  if (loadErr) return dbError(loadErr, "Could not load prayer burn");
  if (!existing) return NextResponse.json({ error: "Prayer burn not found" }, { status: 404 });

  const update: Record<string, unknown> = {};
  if ("title" in body) {
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title || title.length > 160) return NextResponse.json({ error: "title must be non-empty and 160 characters or fewer" }, { status: 400 });
    update.title = title;
  }
  if ("status" in body) {
    if (!isPrayerBurnStatus(body.status)) return NextResponse.json({ error: "Invalid burn status" }, { status: 400 });
    update.status = body.status;
  }

  const hasStart = "startsAt" in body || "starts_at" in body;
  const hasEnd = "endsAt" in body || "ends_at" in body;
  const hasSlotMinutes = "slotMinutes" in body || "slot_minutes" in body;
  const nextStartsAt = hasStart ? String(body.startsAt ?? body.starts_at ?? "").trim() : String(existing.starts_at);
  const nextEndsAt = hasEnd ? String(body.endsAt ?? body.ends_at ?? "").trim() : String(existing.ends_at);
  const nextSlotMinutes = hasSlotMinutes ? Number(body.slotMinutes ?? body.slot_minutes) : Number(existing.slot_minutes);
  if (hasSlotMinutes && (!Number.isInteger(nextSlotMinutes) || nextSlotMinutes < MIN_SLOT_MINUTES || nextSlotMinutes > MAX_SLOT_MINUTES || nextSlotMinutes % 15 !== 0)) {
    return NextResponse.json({ error: `slotMinutes must be a multiple of 15 between ${MIN_SLOT_MINUTES} and ${MAX_SLOT_MINUTES}` }, { status: 400 });
  }

  let rebuild: { starts_at: string; ends_at: string }[] | null = null;
  if (hasStart || hasEnd || hasSlotMinutes) {
    const generated = generateBurnSlotWindows(nextStartsAt, nextEndsAt, nextSlotMinutes);
    if (!generated.ok) return NextResponse.json({ error: generated.error }, { status: 400 });
    const changed =
      Date.parse(nextStartsAt) !== Date.parse(existing.starts_at) ||
      Date.parse(nextEndsAt) !== Date.parse(existing.ends_at) ||
      nextSlotMinutes !== Number(existing.slot_minutes);
    if (changed) {
      rebuild = generated.windows;
      update.starts_at = new Date(nextStartsAt).toISOString();
      update.ends_at = new Date(nextEndsAt).toISOString();
      update.slot_minutes = nextSlotMinutes;
    }
  }

  if (Object.keys(update).length === 0) return NextResponse.json({ error: "No valid fields to update" }, { status: 400 });

  if (rebuild) {
    const { data: slots, error: slotErr } = await auth.ctx.admin
      .from("prayer_burn_slots").select(SLOT_COLUMNS).eq("burn_id", id);
    if (slotErr) return dbError(slotErr, "Could not load watch slots");
    const claimed = ((slots ?? []) as PrayerBurnSlotRow[]).some((s) => s.worship_leader_id || s.intercessor_id);
    if (claimed) {
      return NextResponse.json({ error: "The schedule cannot change after people have claimed watch slots" }, { status: 409 });
    }
  }

  const { data: updated, error: updateErr } = await auth.ctx.admin
    .from("prayer_burns").update(update).eq("id", id).select(BURN_COLUMNS).single();
  if (updateErr || !updated) return dbError(updateErr, "Could not update prayer burn");

  if (rebuild) {
    const { error: delErr } = await auth.ctx.admin.from("prayer_burn_slots").delete().eq("burn_id", id);
    if (delErr) return dbError(delErr, "Could not rebuild watch slots");
    const { error: insErr } = await auth.ctx.admin
      .from("prayer_burn_slots").insert(rebuild.map((w) => ({ burn_id: id, starts_at: w.starts_at, ends_at: w.ends_at })));
    if (insErr) return dbError(insErr, "Could not rebuild watch slots");
  }

  const { data: finalSlots } = await auth.ctx.admin.from("prayer_burn_slots").select(SLOT_COLUMNS).eq("burn_id", id);
  return NextResponse.json({ burn: mapBurnRowToDto(updated as PrayerBurnRow, summarizeBurnSlots((finalSlots ?? []) as PrayerBurnSlotRow[])) });
}

/** DELETE removes a burn with no claimed seats; otherwise 409 (cancel it with PATCH status instead). */
export async function DELETE(_request: Request, { params }: Ctx) {
  const auth = await requireBurnAuth({ managersOnly: true });
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Prayer burn not found" }, { status: 404 });

  const { data: existing, error: loadErr } = await auth.ctx.admin.from("prayer_burns").select("id").eq("id", id).maybeSingle();
  if (loadErr) return dbError(loadErr, "Could not load prayer burn");
  if (!existing) return NextResponse.json({ error: "Prayer burn not found" }, { status: 404 });

  const { data: slots, error: slotErr } = await auth.ctx.admin.from("prayer_burn_slots").select(SLOT_COLUMNS).eq("burn_id", id);
  if (slotErr) return dbError(slotErr, "Could not load watch slots");
  if (((slots ?? []) as PrayerBurnSlotRow[]).some((s) => s.worship_leader_id || s.intercessor_id)) {
    return NextResponse.json({ error: "This prayer burn has claimed watch slots. Cancel it instead of deleting it." }, { status: 409 });
  }

  await auth.ctx.admin.from("prayer_burn_slots").delete().eq("burn_id", id);
  const { error: deleteErr } = await auth.ctx.admin.from("prayer_burns").delete().eq("id", id);
  if (deleteErr) return dbError(deleteErr, "Could not delete prayer burn");
  return NextResponse.json({ ok: true, id });
}
