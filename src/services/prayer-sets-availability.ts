// Prayer Set Scheduling — availability answers and the availability gate.
//
// Member functions use the caller's client and only ever select member-safe
// columns (MEMBER_PERSON_COLUMNS: never carry_over_notes). 517's RLS lets a
// member read/write only their own row while the rotation is
// availability_open, and only with source = 'hub'.

import {
  MEMBER_PERSON_COLUMNS,
  type ManagerAvailabilitySource,
} from "@/lib/prayer-sets/constants";
import { toCsv } from "@/lib/prayer-sets/csv";
import { parseDateRange, type AwayRange } from "@/lib/prayer-sets/dates";
import { ServiceError, throwIfDbError, type Db } from "@/lib/prayer-sets/errors";
import type { AvailabilityFields } from "@/lib/prayer-sets/validate";
import { listPositions } from "./prayer-sets-people";
import { getRotation, listDates } from "./prayer-sets-rotations";

/** What a member sees of their own availability row (no reminder bookkeeping). */
export const MEMBER_AVAILABILITY_COLUMNS =
  "id, rotation_id, person_id, can_serve, current_team, available_days, positions, away_note, away_ranges, frequency, occasional_mondays, commitment_accepted, concerns, source, submitted_at, updated_at";
const MANAGER_AVAILABILITY_COLUMNS = `${MEMBER_AVAILABILITY_COLUMNS}, entered_by, reminder_sent_at, created_at`;
/** Rotation columns a member may see. */
const MEMBER_ROTATION_COLUMNS = "id, name, start_date, end_date, week1_colour, status, form_opens_at, form_closes_at, gate_enabled";

export type AvailabilityRow = {
  id: string;
  rotation_id: string;
  person_id: string;
  can_serve: boolean;
  current_team: string | null;
  available_days: string[];
  positions: string[];
  away_note: string | null;
  away_ranges: string[];
  frequency: string | null;
  occasional_mondays: boolean;
  commitment_accepted: boolean;
  concerns: string | null;
  source: string;
  submitted_at: string | null;
  updated_at: string;
  entered_by?: string | null;
  reminder_sent_at?: Record<string, string>;
};

/** daterange literals → inclusive { from, to } for the API. */
function withRanges<T extends { away_ranges?: unknown }>(row: T): Omit<T, "away_ranges"> & { away_ranges: AwayRange[] } {
  const ranges: unknown[] = Array.isArray(row.away_ranges) ? row.away_ranges : [];
  return {
    ...row,
    away_ranges: ranges.map(parseDateRange).filter((r): r is AwayRange => !!r),
  };
}

async function myPerson(db: Db, userId: string) {
  const { data, error } = await db
    .from("prayer_set_people")
    .select(MEMBER_PERSON_COLUMNS)
    .eq("user_id", userId)
    .maybeSingle();
  throwIfDbError(error, "Could not load your list entry");
  return data as { id: string; user_id: string; display_name: string; eligible: boolean; current_team: string | null } | null;
}

export async function getMyAvailability(db: Db, userId: string, rotationId: string) {
  const person = await myPerson(db, userId);
  if (!person) throw new ServiceError(404, "You are not on the prayer set list");
  const { data: rotation, error } = await db
    .from("prayer_set_rotations")
    .select(MEMBER_ROTATION_COLUMNS)
    .eq("id", rotationId)
    .maybeSingle();
  throwIfDbError(error, "Could not load the rotation");
  if (!rotation) throw new ServiceError(404, "Rotation not found");
  const [{ data: row, error: aErr }, positions, dates] = await Promise.all([
    db
      .from("prayer_set_availability")
      .select(MEMBER_AVAILABILITY_COLUMNS)
      .eq("rotation_id", rotationId)
      .eq("person_id", person.id)
      .maybeSingle(),
    listPositions(db),
    listDates(db, rotationId),
  ]);
  throwIfDbError(aErr, "Could not load your answer");
  return {
    rotation,
    person,
    availability: row ? withRanges(row as AvailabilityRow) : null,
    positions: positions.map(({ id, label, is_optional, sort_order }) => ({ id, label, is_optional, sort_order })),
    dates: dates.map(({ set_date, weekday, colour }) => ({ set_date, weekday, colour })),
    open: (rotation as { status: string }).status === "availability_open",
  };
}

export async function submitMyAvailability(db: Db, userId: string, rotationId: string, fields: AvailabilityFields) {
  const person = await myPerson(db, userId);
  if (!person) throw new ServiceError(404, "You are not on the prayer set list");
  if (!person.eligible) throw new ServiceError(403, "You are not on this rotation's eligible list");
  const { data: rotation, error } = await db
    .from("prayer_set_rotations")
    .select("id, status")
    .eq("id", rotationId)
    .maybeSingle();
  throwIfDbError(error, "Could not load the rotation");
  if (!rotation) throw new ServiceError(404, "Rotation not found");
  if ((rotation as { status: string }).status !== "availability_open") {
    throw new ServiceError(409, "The availability form for this rotation is not open");
  }
  if (fields.can_serve === undefined) throw new ServiceError(400, "can_serve is required");
  if (fields.can_serve) {
    if (!fields.available_days || fields.available_days.length === 0) throw new ServiceError(400, "Pick at least one day");
    if (fields.commitment_accepted !== true) throw new ServiceError(400, "Please accept the commitment statement");
  }
  const { data, error: upErr } = await db
    .from("prayer_set_availability")
    .upsert(
      {
        ...fields,
        rotation_id: rotationId,
        person_id: person.id,
        source: "hub",
        submitted_at: new Date().toISOString(),
        entered_by: userId,
      },
      { onConflict: "rotation_id,person_id" }
    )
    .select(MEMBER_AVAILABILITY_COLUMNS)
    .single();
  throwIfDbError(upErr, "Could not save your answer");
  return withRanges(data as AvailabilityRow);
}

/**
 * The gate: the caller's own pending rotations, from 517's definer function.
 * Fails OPEN — any error (tables / function not migrated yet) is "nothing
 * pending", so the gate can never lock anyone out of the Hub.
 */
export async function pendingAvailability(db: Db): Promise<unknown[]> {
  try {
    const { data, error } = await db.rpc("prayer_set_pending_availability");
    if (error || !Array.isArray(data)) return [];
    return data;
  } catch {
    return [];
  }
}

type ListPerson = {
  id: string;
  user_id: string | null;
  display_name: string;
  email: string | null;
  eligible: boolean;
  evaluation_level: string | null;
  current_team: string | null;
};

export async function listAvailability(db: Db, rotationId: string) {
  const rotation = await getRotation(db, rotationId);
  const [peopleRes, rowsRes] = await Promise.all([
    db
      .from("prayer_set_people")
      .select("id, user_id, display_name, email, eligible, evaluation_level, current_team")
      .order("display_name", { ascending: true }),
    db.from("prayer_set_availability").select(MANAGER_AVAILABILITY_COLUMNS).eq("rotation_id", rotationId),
  ]);
  throwIfDbError(peopleRes.error, "Could not load the eligible list");
  throwIfDbError(rowsRes.error, "Could not load availability");
  const byPerson = new Map(((rowsRes.data ?? []) as AvailabilityRow[]).map((r) => [r.person_id, r]));
  const rows = ((peopleRes.data ?? []) as ListPerson[])
    .filter((p) => p.eligible || byPerson.has(p.id))
    .map((p) => {
      const a = byPerson.get(p.id);
      return {
        person: p,
        availability: a ? withRanges(a) : null,
        state: a?.submitted_at ? "submitted" : "pending",
      };
    });
  return {
    rotation,
    rows,
    counts: {
      total: rows.length,
      submitted: rows.filter((r) => r.state === "submitted").length,
      pending: rows.filter((r) => r.state === "pending").length,
    },
  };
}

export function availabilityCsv(list: Awaited<ReturnType<typeof listAvailability>>): string {
  const header = [
    "name",
    "email",
    "evaluation_level",
    "state",
    "can_serve",
    "current_team",
    "available_days",
    "positions",
    "away_dates",
    "away_note",
    "frequency",
    "occasional_mondays",
    "commitment_accepted",
    "concerns",
    "source",
    "submitted_at",
  ];
  const rows = list.rows.map(({ person, availability: a, state }) => [
    person.display_name,
    person.email ?? "",
    person.evaluation_level ?? "",
    state,
    a?.submitted_at ? (a.can_serve ? "yes" : "no") : "",
    a?.current_team ?? person.current_team ?? "",
    a?.available_days ?? [],
    a?.positions ?? [],
    (a?.away_ranges ?? []).map((r) => (r.from === r.to ? r.from : `${r.from} to ${r.to}`)),
    a?.away_note ?? "",
    a?.frequency ?? "",
    a?.submitted_at ? (a.occasional_mondays ? "yes" : "no") : "",
    a?.submitted_at ? (a.commitment_accepted ? "yes" : "no") : "",
    a?.concerns ?? "",
    a?.submitted_at ? a.source : "",
    a?.submitted_at ?? "",
  ]);
  return toCsv(header, rows);
}

/** A manager records (or overrides) someone's answer, e.g. one given on Slack. */
export async function managerSetAvailability(
  db: Db,
  actorId: string,
  rotationId: string,
  personId: string,
  source: ManagerAvailabilitySource,
  fields: AvailabilityFields
) {
  await getRotation(db, rotationId);
  const { data: person, error } = await db.from("prayer_set_people").select("id").eq("id", personId).maybeSingle();
  throwIfDbError(error, "Could not load the person");
  if (!person) throw new ServiceError(404, "Person not found");
  const { data, error: upErr } = await db
    .from("prayer_set_availability")
    .upsert(
      {
        ...fields,
        rotation_id: rotationId,
        person_id: personId,
        source,
        submitted_at: new Date().toISOString(),
        entered_by: actorId,
      },
      { onConflict: "rotation_id,person_id" }
    )
    .select(MANAGER_AVAILABILITY_COLUMNS)
    .single();
  throwIfDbError(upErr, "Could not save the answer");
  return withRanges(data as AvailabilityRow);
}
