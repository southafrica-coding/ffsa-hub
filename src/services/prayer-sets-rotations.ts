// Prayer Set Scheduling — rotations, their set dates and grid cells.
// Manager-only (caller's client; RLS: managers read/write all).

import { planRotationDates, type PlannedDate } from "@/lib/prayer-sets/dates";
import { ServiceError, throwIfDbError, type Db } from "@/lib/prayer-sets/errors";
import { normaliseTemplate, slotsForWeekday, type SlotTemplateEntry } from "@/lib/prayer-sets/slots";
import type { RotationCreate, RotationPatch } from "@/lib/prayer-sets/validate";
import { positionIdSet } from "./prayer-sets-people";

export const ROTATION_COLUMNS =
  "id, name, start_date, end_date, week1_colour, status, form_opens_at, form_closes_at, reminder_days_before, gate_enabled, finalized_at, finalized_by, created_at, updated_at";
export const DATE_COLUMNS = "id, rotation_id, set_date, weekday, colour";

export type RotationRow = {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  week1_colour: "blue" | "red";
  status: string;
  form_opens_at: string | null;
  form_closes_at: string | null;
  reminder_days_before: number[];
  gate_enabled: boolean;
  finalized_at: string | null;
  finalized_by: string | null;
  created_at: string;
  updated_at: string;
};
export type DateRow = { id: string; rotation_id: string; set_date: string; weekday: string; colour: string };

export async function listRotations(db: Db) {
  const { data, error } = await db
    .from("prayer_set_rotations")
    .select(ROTATION_COLUMNS)
    .order("start_date", { ascending: false });
  throwIfDbError(error, "Could not load rotations");
  const rotations = (data ?? []) as RotationRow[];
  // Date counts, so the list can show "16 set dates".
  const counts = new Map<string, number>();
  if (rotations.length) {
    const { data: dates } = await db
      .from("prayer_set_rotation_dates")
      .select("rotation_id")
      .in("rotation_id", rotations.map((r) => r.id));
    for (const d of (dates ?? []) as { rotation_id: string }[]) counts.set(d.rotation_id, (counts.get(d.rotation_id) ?? 0) + 1);
  }
  return rotations.map((r) => ({ ...r, date_count: counts.get(r.id) ?? 0 }));
}

export async function getRotation(db: Db, id: string): Promise<RotationRow> {
  const { data, error } = await db.from("prayer_set_rotations").select(ROTATION_COLUMNS).eq("id", id).maybeSingle();
  throwIfDbError(error, "Could not load the rotation");
  if (!data) throw new ServiceError(404, "Rotation not found");
  return data as RotationRow;
}

export async function listDates(db: Db, rotationId: string): Promise<DateRow[]> {
  const { data, error } = await db
    .from("prayer_set_rotation_dates")
    .select(DATE_COLUMNS)
    .eq("rotation_id", rotationId)
    .order("set_date", { ascending: true });
  throwIfDbError(error, "Could not load the rotation dates");
  return (data ?? []) as DateRow[];
}

/** Insert date rows and their cells. */
async function insertDatesWithSlots(
  db: Db,
  rotationId: string,
  planned: PlannedDate[],
  template: SlotTemplateEntry[],
  actorId: string
): Promise<{ dates: DateRow[]; slotCount: number }> {
  if (planned.length === 0) return { dates: [], slotCount: 0 };
  const { data: dateRows, error } = await db
    .from("prayer_set_rotation_dates")
    .insert(planned.map((d) => ({ rotation_id: rotationId, ...d })))
    .select(DATE_COLUMNS);
  throwIfDbError(error, "Could not add the set dates");
  const dates = (dateRows ?? []) as DateRow[];
  const slots = dates.flatMap((d) =>
    slotsForWeekday(d.weekday as PlannedDate["weekday"], template).map((s) => ({
      rotation_id: rotationId,
      date_id: d.id,
      ...s,
      updated_by: actorId,
    }))
  );
  if (slots.length) {
    const { error: slotErr } = await db.from("prayer_set_slots").insert(slots);
    throwIfDbError(slotErr, "Could not create the grid");
  }
  return { dates, slotCount: slots.length };
}

/**
 * Create a rotation with its set dates and an empty grid. Thursday cells are
 * worship leader / vocals / keys only. gate_enabled defaults to false. If a
 * later step fails the rotation is deleted again (dates and cells cascade).
 */
export async function createRotation(db: Db, input: RotationCreate, actorId: string) {
  const plan = planRotationDates(input);
  if (!plan.ok) throw new ServiceError(400, plan.error);
  const tpl = normaliseTemplate(input.slot_template, await positionIdSet(db));
  if (!tpl.ok) throw new ServiceError(400, tpl.error);

  const row: Record<string, unknown> = {
    name: input.name,
    start_date: input.start_date,
    end_date: input.end_date,
    week1_colour: input.week1_colour,
    form_opens_at: input.form_opens_at,
    form_closes_at: input.form_closes_at,
    gate_enabled: input.gate_enabled,
    status: "draft",
  };
  if (input.reminder_days_before) row.reminder_days_before = input.reminder_days_before;

  const { data, error } = await db.from("prayer_set_rotations").insert(row).select(ROTATION_COLUMNS).single();
  throwIfDbError(error, "Could not create the rotation");
  const rotation = data as RotationRow;
  try {
    const { dates, slotCount } = await insertDatesWithSlots(db, rotation.id, plan.dates, tpl.template, actorId);
    return { rotation, dates, slot_count: slotCount };
  } catch (e) {
    await db.from("prayer_set_rotations").delete().eq("id", rotation.id);
    throw e;
  }
}

/**
 * Seed a pending availability row (submitted_at NULL) for every eligible
 * person who has none yet. Existing answers are never touched.
 */
export async function seedPendingAvailability(db: Db, rotationId: string): Promise<number> {
  const { data: people, error } = await db.from("prayer_set_people").select("id").eq("eligible", true);
  throwIfDbError(error, "Could not load the eligible list");
  const ids = ((people ?? []) as { id: string }[]).map((p) => p.id);
  if (ids.length === 0) return 0;
  const { data: existing, error: exErr } = await db
    .from("prayer_set_availability")
    .select("person_id")
    .eq("rotation_id", rotationId);
  throwIfDbError(exErr, "Could not load availability");
  const have = new Set(((existing ?? []) as { person_id: string }[]).map((a) => a.person_id));
  const missing = ids.filter((id) => !have.has(id));
  if (missing.length === 0) return 0;
  const { error: insErr } = await db.from("prayer_set_availability").upsert(
    missing.map((person_id) => ({ rotation_id: rotationId, person_id, source: "hub", submitted_at: null })),
    { onConflict: "rotation_id,person_id", ignoreDuplicates: true }
  );
  throwIfDbError(insErr, "Could not seed availability");
  return missing.length;
}

export async function updateRotation(db: Db, id: string, patch: RotationPatch, actorId: string) {
  const current = await getRotation(db, id);
  const { dates: newDates, ...cols } = patch;
  const update: Record<string, unknown> = { ...cols };

  const start = patch.start_date ?? current.start_date;
  const end = patch.end_date ?? current.end_date;
  if (end < start) throw new ServiceError(400, "end_date is before start_date");
  const opens = patch.form_opens_at !== undefined ? patch.form_opens_at : current.form_opens_at;
  const closes = patch.form_closes_at !== undefined ? patch.form_closes_at : current.form_closes_at;
  if (opens && closes && Date.parse(closes) < Date.parse(opens)) throw new ServiceError(400, "form_closes_at is before form_opens_at");

  if (patch.status === "final" && current.status !== "final") {
    update.finalized_at = new Date().toISOString();
    update.finalized_by = actorId;
  }

  // Replace the set dates: drop removed ones (their cells cascade), add new
  // ones with fresh cells, recolour kept ones.
  let datesChanged: { added: number; removed: number; recoloured: number } | null = null;
  if (!newDates && !patch.week1_colour && (patch.start_date || patch.end_date)) {
    // Only the bounds moved: every existing date must still fit.
    const outside = (await listDates(db, id)).filter((d) => d.set_date < start || d.set_date > end);
    if (outside.length) throw new ServiceError(400, `Set dates outside the new range: ${outside.map((d) => d.set_date).join(", ")}`);
  }
  if (newDates || patch.week1_colour) {
    const existing = await listDates(db, id);
    const wanted = newDates ?? existing.map((d) => ({ date: d.set_date }));
    const plan = planRotationDates({
      start_date: start,
      end_date: end,
      week1_colour: patch.week1_colour ?? current.week1_colour,
      dates: wanted,
    });
    if (!plan.ok) throw new ServiceError(400, plan.error);
    const byDate = new Map(existing.map((d) => [d.set_date, d]));
    const wantedSet = new Set(plan.dates.map((d) => d.set_date));
    const removed = existing.filter((d) => !wantedSet.has(d.set_date));
    const added = plan.dates.filter((d) => !byDate.has(d.set_date));
    const recolour = plan.dates.filter((d) => byDate.has(d.set_date) && byDate.get(d.set_date)!.colour !== d.colour);
    if (removed.length) {
      const { error } = await db.from("prayer_set_rotation_dates").delete().in("id", removed.map((d) => d.id));
      throwIfDbError(error, "Could not remove set dates");
    }
    for (const d of recolour) {
      const { error } = await db.from("prayer_set_rotation_dates").update({ colour: d.colour }).eq("id", byDate.get(d.set_date)!.id);
      throwIfDbError(error, "Could not recolour a set date");
    }
    if (added.length) {
      const tpl = normaliseTemplate(undefined, await positionIdSet(db));
      if (!tpl.ok) throw new ServiceError(400, tpl.error);
      await insertDatesWithSlots(db, id, added, tpl.template, actorId);
    }
    datesChanged = { added: added.length, removed: removed.length, recoloured: recolour.length };
  }

  let rotation = current;
  if (Object.keys(update).length) {
    const { data, error } = await db.from("prayer_set_rotations").update(update).eq("id", id).select(ROTATION_COLUMNS).single();
    throwIfDbError(error, "Could not update the rotation");
    rotation = data as RotationRow;
  }

  let seeded = 0;
  if (patch.status === "availability_open") seeded = await seedPendingAvailability(db, id);

  return { rotation, seeded, dates_changed: datesChanged };
}
