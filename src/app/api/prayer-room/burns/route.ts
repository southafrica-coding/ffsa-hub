import { NextResponse } from "next/server";
import {
  generateBurnSlotWindows,
  isPrayerBurnStatus,
  mapBurnRowToDto,
  mapSlotRowToDto,
  summarizeBurnSlots,
  type PrayerBurnRow,
  type PrayerBurnSlotRow,
  type PrayerBurnStatus,
} from "@/lib/prayer-burn";
import { BURN_COLUMNS, SLOT_COLUMNS, dbError, readJsonObject, requireBurnAuth } from "./_lib";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireBurnAuth();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const statusParam = url.searchParams.get("status");
  const upcomingOnly = url.searchParams.get("upcoming") === "true";
  if (statusParam && !isPrayerBurnStatus(statusParam)) {
    return NextResponse.json({ error: "Invalid burn status filter" }, { status: 400 });
  }

  let query = auth.ctx.admin.from("prayer_burns").select(BURN_COLUMNS).order("starts_at", { ascending: true });
  if (statusParam) {
    if (!auth.ctx.isManager && (statusParam === "draft" || statusParam === "cancelled")) {
      return NextResponse.json({ canManage: false, burns: [] });
    }
    query = query.eq("status", statusParam);
  } else if (!auth.ctx.isManager) {
    query = query.in("status", ["open", "live", "completed"]);
  }
  if (upcomingOnly) query = query.gte("ends_at", new Date().toISOString());

  const { data: burns, error } = await query;
  if (error) return dbError(error, "Could not load prayer burns");

  const burnRows = (burns ?? []) as PrayerBurnRow[];
  const slotsByBurn = new Map<string, PrayerBurnSlotRow[]>();
  if (burnRows.length > 0) {
    const { data: slots, error: slotErr } = await auth.ctx.admin
      .from("prayer_burn_slots").select(SLOT_COLUMNS).in("burn_id", burnRows.map((b) => b.id));
    if (slotErr) return dbError(slotErr, "Could not load prayer burn slots");
    for (const s of (slots ?? []) as PrayerBurnSlotRow[]) {
      const list = slotsByBurn.get(s.burn_id) ?? [];
      list.push(s);
      slotsByBurn.set(s.burn_id, list);
    }
  }

  return NextResponse.json({
    canManage: auth.ctx.isManager,
    burns: burnRows.map((b) => mapBurnRowToDto(b, summarizeBurnSlots(slotsByBurn.get(b.id) ?? []))),
  });
}

export async function POST(request: Request) {
  const auth = await requireBurnAuth({ managersOnly: true });
  if (!auth.ok) return auth.response;

  const body = await readJsonObject(request);
  if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

  const title = typeof body.title === "string" ? body.title.trim() : "";
  const startsAt = String(body.startsAt ?? body.starts_at ?? "").trim();
  const endsAt = String(body.endsAt ?? body.ends_at ?? "").trim();
  const slotMinutes = Number(body.slotMinutes ?? body.slot_minutes ?? 60);
  const rawStatus = body.status ?? "open";
  const generateSlots = body.generateSlots !== false && body.generate_slots !== false;

  if (!title || title.length > 160) {
    return NextResponse.json({ error: "title is required and must be 160 characters or fewer" }, { status: 400 });
  }
  if (!isPrayerBurnStatus(rawStatus)) return NextResponse.json({ error: "Invalid burn status" }, { status: 400 });
  const status: PrayerBurnStatus = rawStatus;

  const generated = generateBurnSlotWindows(startsAt, endsAt, slotMinutes);
  if (!generated.ok) return NextResponse.json({ error: generated.error }, { status: 400 });

  const { data: createdBurn, error: burnErr } = await auth.ctx.admin
    .from("prayer_burns")
    .insert({
      title,
      starts_at: new Date(startsAt).toISOString(),
      ends_at: new Date(endsAt).toISOString(),
      slot_minutes: slotMinutes,
      status,
      created_by: auth.ctx.userId,
    })
    .select(BURN_COLUMNS)
    .single();
  if (burnErr || !createdBurn) return dbError(burnErr, "Could not create prayer burn");

  let createdSlots: PrayerBurnSlotRow[] = [];
  if (generateSlots && generated.windows.length > 0) {
    const { data: insertedSlots, error: slotErr } = await auth.ctx.admin
      .from("prayer_burn_slots")
      .insert(generated.windows.map((w) => ({ burn_id: createdBurn.id, starts_at: w.starts_at, ends_at: w.ends_at })))
      .select(SLOT_COLUMNS)
      .order("starts_at", { ascending: true });
    if (slotErr) {
      console.error("[prayer-room/burns] slot generation failed; removing the burn", slotErr);
      await auth.ctx.admin.from("prayer_burns").delete().eq("id", createdBurn.id);
      return NextResponse.json({ error: "Could not create the prayer burn watch slots" }, { status: 500 });
    }
    createdSlots = (insertedSlots ?? []) as PrayerBurnSlotRow[];
  }

  return NextResponse.json(
    {
      burn: mapBurnRowToDto(createdBurn as PrayerBurnRow, summarizeBurnSlots(createdSlots)),
      slots: createdSlots.map((s) => mapSlotRowToDto(s)),
    },
    { status: 201 }
  );
}
