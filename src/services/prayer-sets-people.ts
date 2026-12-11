// Prayer Set Scheduling — the eligible list (prayer_set_people) and positions.
// Manager-only: every function takes the caller's client (RLS: managers read
// and write every row), plus the admin client only to match emails to Hub
// accounts on import (users is own-row-or-admin).

import { MANAGER_PERSON_COLUMNS } from "@/lib/prayer-sets/constants";
import {
  buildQualMap,
  positionQualifications,
  type Position,
  type QualMap,
} from "@/lib/prayer-sets/candidates";
import { ServiceError, throwIfDbError, type Db } from "@/lib/prayer-sets/errors";
import { importRowToPersonInput, type ImportRow } from "@/lib/prayer-sets/import";
import { parsePersonFields, type PersonFields } from "@/lib/prayer-sets/validate";

export type PersonRow = {
  id: string;
  user_id: string | null;
  display_name: string;
  email: string | null;
  pco_person_id: string | null;
  in_pco: boolean;
  eligible: boolean;
  evaluation_level: string | null;
  cleared_positions: string[];
  current_team: string | null;
  carry_over_notes: string | null;
  added_by: string | null;
  created_at: string;
  updated_at: string;
};

export async function listPositions(db: Db): Promise<Position[]> {
  const { data, error } = await db
    .from("prayer_set_positions")
    .select("id, label, seat_type_id, is_optional, sort_order")
    .order("sort_order", { ascending: true });
  throwIfDbError(error, "Could not load positions");
  return (data ?? []) as Position[];
}

export async function positionIdSet(db: Db): Promise<Set<string>> {
  return new Set((await listPositions(db)).map((p) => p.id));
}

/** Seat states for linked people (prayer_room_qualifications is readable by any signed-in user). */
export async function loadQualMap(db: Db, userIds: string[]): Promise<QualMap> {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return new Map();
  const { data, error } = await db
    .from("prayer_room_qualifications")
    .select("user_id, seat_type_id, state")
    .in("user_id", ids);
  throwIfDbError(error, "Could not load qualifications");
  return buildQualMap((data ?? []) as { user_id: string; seat_type_id: string; state: string }[]);
}

export async function listPeople(db: Db) {
  const [positions, peopleRes] = await Promise.all([
    listPositions(db),
    db.from("prayer_set_people").select(MANAGER_PERSON_COLUMNS).order("display_name", { ascending: true }),
  ]);
  throwIfDbError(peopleRes.error, "Could not load the eligible list");
  const rows = (peopleRes.data ?? []) as PersonRow[];
  const quals = await loadQualMap(
    db,
    rows.map((r) => r.user_id).filter((u): u is string => !!u)
  );
  return {
    people: rows.map((r) => ({
      ...r,
      // position id → not_evaluated | in_training | signed_off, via the
      // position's mapped seat. Empty for people without a Hub account.
      seat_qualifications: positionQualifications(r, positions, quals),
    })),
    positions,
  };
}

export async function createPerson(db: Db, fields: PersonFields, actorId: string): Promise<PersonRow> {
  const { data, error } = await db
    .from("prayer_set_people")
    .insert({ ...fields, added_by: actorId })
    .select(MANAGER_PERSON_COLUMNS)
    .single();
  throwIfDbError(error, "Could not add the person");
  return data as PersonRow;
}

export async function updatePerson(db: Db, id: string, fields: PersonFields): Promise<PersonRow> {
  if (Object.keys(fields).length === 0) throw new ServiceError(400, "Nothing to update");
  const { data, error } = await db
    .from("prayer_set_people")
    .update(fields)
    .eq("id", id)
    .select(MANAGER_PERSON_COLUMNS)
    .maybeSingle();
  throwIfDbError(error, "Could not update the person");
  if (!data) throw new ServiceError(404, "Person not found");
  return data as PersonRow;
}

export type ImportResult = {
  created: number;
  updated: number;
  linked: number;
  errors: { row: number; error: string }[];
  warnings: { row: number; warning: string }[];
};

/**
 * Bulk import (MASTER sheet evaluation levels). Each row matches an existing
 * person by Hub account, then PCO id, then email, then (unique) name; a match
 * is updated with only the columns the sheet carries, anything else is added.
 * An email that belongs to exactly one Hub account links it (user_id) when the
 * row has none and that account is not already on the list.
 */
export async function importPeople(
  db: Db,
  admin: Db,
  rows: ImportRow[],
  actorId: string
): Promise<ImportResult> {
  if (rows.length === 0) throw new ServiceError(400, "No rows to import");
  if (rows.length > 1000) throw new ServiceError(400, "At most 1000 rows per import");

  const positionIds = await positionIdSet(db);
  const existingRes = await db.from("prayer_set_people").select(MANAGER_PERSON_COLUMNS);
  throwIfDbError(existingRes.error, "Could not load the eligible list");
  const existing = (existingRes.data ?? []) as PersonRow[];

  const result: ImportResult = { created: 0, updated: 0, linked: 0, errors: [], warnings: [] };

  // Parse everything first.
  const parsed: { row: number; fields: PersonFields }[] = [];
  rows.forEach((raw, i) => {
    const rowNo = i + 1;
    const loose = importRowToPersonInput(raw, positionIds);
    if (!loose.ok) {
      result.errors.push({ row: rowNo, error: loose.error });
      return;
    }
    loose.warnings.forEach((w) => result.warnings.push({ row: rowNo, warning: w }));
    const strict = parsePersonFields(loose.value, positionIds, { requireName: true });
    if (!strict.ok) {
      result.errors.push({ row: rowNo, error: strict.error });
      return;
    }
    parsed.push({ row: rowNo, fields: strict.value });
  });

  // Email → Hub account (admin read; only exact, single matches).
  const emails = [...new Set(parsed.map((p) => p.fields.email).filter((e): e is string => !!e))];
  const userByEmail = new Map<string, string>();
  if (emails.length > 0) {
    const { data } = await admin.from("users").select("id, email").in("email", emails);
    const counts = new Map<string, number>();
    for (const u of (data ?? []) as { id: string; email: string | null }[]) {
      const e = (u.email ?? "").toLowerCase();
      counts.set(e, (counts.get(e) ?? 0) + 1);
      userByEmail.set(e, u.id);
    }
    for (const [e, n] of counts) if (n > 1) userByEmail.delete(e);
  }
  const linkedUsers = new Set(existing.map((p) => p.user_id).filter(Boolean) as string[]);

  const byName = new Map<string, PersonRow[]>();
  for (const p of existing) {
    const k = p.display_name.toLowerCase();
    byName.set(k, [...(byName.get(k) ?? []), p]);
  }
  const findMatch = (f: PersonFields): PersonRow | undefined =>
    (f.user_id && existing.find((p) => p.user_id === f.user_id)) ||
    (f.pco_person_id && existing.find((p) => p.pco_person_id === f.pco_person_id)) ||
    (f.email && existing.find((p) => p.email === f.email)) ||
    (byName.get((f.display_name ?? "").toLowerCase())?.length === 1 ? byName.get((f.display_name ?? "").toLowerCase())![0] : undefined);

  for (const { row, fields } of parsed) {
    const match = findMatch(fields);
    const f: PersonFields = { ...fields };
    if (!f.user_id && f.email && !(match && match.user_id)) {
      const uid = userByEmail.get(f.email);
      if (uid && !linkedUsers.has(uid)) {
        f.user_id = uid;
        linkedUsers.add(uid);
        result.linked += 1;
      }
    }
    if (match) {
      // Keep the list's own display name (nicknames differ between sheets).
      delete f.display_name;
      const { error } = await db.from("prayer_set_people").update(f).eq("id", match.id);
      if (error) result.errors.push({ row, error: error.message ?? "update failed" });
      else result.updated += 1;
    } else {
      const { data, error } = await db
        .from("prayer_set_people")
        .insert({ ...f, added_by: actorId })
        .select(MANAGER_PERSON_COLUMNS)
        .single();
      if (error) result.errors.push({ row, error: error.message ?? "insert failed" });
      else {
        result.created += 1;
        const created = data as PersonRow;
        existing.push(created);
        const k = created.display_name.toLowerCase();
        byName.set(k, [...(byName.get(k) ?? []), created]);
      }
    }
  }
  return result;
}
