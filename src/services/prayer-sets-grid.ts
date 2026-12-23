// Prayer Set Scheduling — the rotation builder grid and the sub finder.
//
// Options are informational: the grid lists who fits a cell, but assigning
// anyone (or no one) is never blocked and no scheduling rules are checked.

import {
  candidatesFor,
  type CandidateAvailability,
  type CandidatePerson,
  type Position,
  type QualMap,
} from "@/lib/prayer-sets/candidates";
import { isIsoDate } from "@/lib/prayer-sets/dates";
import { ServiceError, throwIfDbError, type Db } from "@/lib/prayer-sets/errors";
import type { SlotPatch } from "@/lib/prayer-sets/validate";
import { listPositions, loadQualMap } from "./prayer-sets-people";
import { getRotation, listDates, type DateRow, type RotationRow } from "./prayer-sets-rotations";

export const SLOT_COLUMNS = "id, rotation_id, date_id, section, position_id, slot_index, person_id, is_open, updated_by, updated_at";
/** The person columns the grid / sub finder need. Never carry_over_notes. */
const CANDIDATE_PERSON_COLUMNS = "id, user_id, display_name, eligible, evaluation_level, cleared_positions, current_team";

export type SlotRow = {
  id: string;
  rotation_id: string;
  date_id: string;
  section: string;
  position_id: string;
  slot_index: number;
  person_id: string | null;
  is_open: boolean;
  updated_by: string | null;
  updated_at: string;
};

export type RotationContext = {
  rotation: RotationRow;
  dates: DateRow[];
  positions: Position[];
  slots: SlotRow[];
  people: CandidatePerson[];
  availabilityByPerson: Map<string, CandidateAvailability>;
  quals: QualMap;
};

export async function listSlots(db: Db, rotationId: string): Promise<SlotRow[]> {
  const { data, error } = await db.from("prayer_set_slots").select(SLOT_COLUMNS).eq("rotation_id", rotationId);
  throwIfDbError(error, "Could not load the grid");
  return (data ?? []) as SlotRow[];
}

export async function loadRotationContext(db: Db, rotationId: string): Promise<RotationContext> {
  const rotation = await getRotation(db, rotationId);
  const [dates, positions, slots, peopleRes, availRes] = await Promise.all([
    listDates(db, rotationId),
    listPositions(db),
    listSlots(db, rotationId),
    db.from("prayer_set_people").select(CANDIDATE_PERSON_COLUMNS).order("display_name", { ascending: true }),
    db
      .from("prayer_set_availability")
      .select("person_id, can_serve, current_team, available_days, positions, away_ranges, frequency, submitted_at")
      .eq("rotation_id", rotationId),
  ]);
  throwIfDbError(peopleRes.error, "Could not load the eligible list");
  throwIfDbError(availRes.error, "Could not load availability");
  const people = (peopleRes.data ?? []) as CandidatePerson[];
  const quals = await loadQualMap(
    db,
    people.map((p) => p.user_id).filter((u): u is string => !!u)
  );
  return {
    rotation,
    dates,
    positions,
    slots,
    people,
    availabilityByPerson: new Map(((availRes.data ?? []) as CandidateAvailability[]).map((a) => [a.person_id, a])),
    quals,
  };
}

export async function getGrid(db: Db, rotationId: string) {
  const ctx = await loadRotationContext(db, rotationId);
  const dateById = new Map(ctx.dates.map((d) => [d.id, d]));
  const posById = new Map(ctx.positions.map((p) => [p.id, p]));
  const nameById = new Map(ctx.people.map((p) => [p.id, p.display_name]));

  // Days each person is already on (shown next to options; never blocks).
  const daysOn = new Map<string, Set<string>>();
  for (const s of ctx.slots) {
    if (!s.person_id) continue;
    const d = dateById.get(s.date_id)?.set_date;
    if (!d) continue;
    if (!daysOn.has(s.person_id)) daysOn.set(s.person_id, new Set());
    daysOn.get(s.person_id)!.add(d);
  }

  const optionsBySlotId: Record<string, unknown[]> = {};
  const cache = new Map<string, ReturnType<typeof candidatesFor>>();
  for (const s of ctx.slots) {
    const date = dateById.get(s.date_id);
    const pos = posById.get(s.position_id);
    if (!date || !pos) {
      optionsBySlotId[s.id] = [];
      continue;
    }
    const key = `${date.set_date}:${pos.id}`;
    if (!cache.has(key)) {
      cache.set(
        key,
        candidatesFor({
          date: date.set_date,
          position: pos,
          people: ctx.people,
          availabilityByPerson: ctx.availabilityByPerson,
          quals: ctx.quals,
        })
      );
    }
    optionsBySlotId[s.id] = cache.get(key)!.map((c) => ({
      ...c,
      days_on: daysOn.get(c.person_id)?.size ?? 0,
      on_this_date: daysOn.get(c.person_id)?.has(date.set_date) ?? false,
    }));
  }

  return {
    rotation: ctx.rotation,
    dates: ctx.dates,
    positions: ctx.positions,
    slots: ctx.slots.map((s) => ({ ...s, person_name: s.person_id ? (nameById.get(s.person_id) ?? null) : null })),
    optionsBySlotId,
  };
}

export async function updateSlot(db: Db, actorId: string, rotationId: string, slotId: string, patch: SlotPatch) {
  if (patch.person_id) {
    const { data: person, error } = await db.from("prayer_set_people").select("id").eq("id", patch.person_id).maybeSingle();
    throwIfDbError(error, "Could not load the person");
    if (!person) throw new ServiceError(404, "Person not found");
  }
  const { data, error } = await db
    .from("prayer_set_slots")
    .update({ ...patch, updated_by: actorId })
    .eq("id", slotId)
    .eq("rotation_id", rotationId)
    .select(SLOT_COLUMNS)
    .maybeSingle();
  throwIfDbError(error, "Could not update the cell");
  if (!data) throw new ServiceError(404, "Cell not found in this rotation");
  return data as SlotRow;
}

/**
 * Who can sub for a position on a date: the grid's option rules, minus
 * everyone already on any set that date.
 */
export function subCandidates(ctx: RotationContext, date: string, positionId: string) {
  if (!isIsoDate(date)) throw new ServiceError(400, "date must be YYYY-MM-DD");
  const position = ctx.positions.find((p) => p.id === positionId);
  if (!position) throw new ServiceError(400, "Unknown position");
  const dateRow = ctx.dates.find((d) => d.set_date === date);
  if (!dateRow) throw new ServiceError(404, "That date is not in this rotation");
  const onThatDate = new Set(
    ctx.slots.filter((s) => s.date_id === dateRow.id && s.person_id).map((s) => s.person_id as string)
  );
  return candidatesFor({
    date,
    position,
    people: ctx.people,
    availabilityByPerson: ctx.availabilityByPerson,
    quals: ctx.quals,
    exclude: onThatDate,
  });
}

/** Members see only who could sub, not levels, qualifications or availability details. */
export function memberSafeCandidate(c: ReturnType<typeof candidatesFor>[number]) {
  return { person_id: c.person_id, display_name: c.display_name };
}
