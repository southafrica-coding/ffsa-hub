// Who can go in a cell (grid dropdown) or cover one (sub finder).
//
// Informational only: the grid shows these as options but never blocks an
// assignment, and no scheduling rules (twice a week, back-to-back, MD rule…)
// are checked here — Jaden decides.
//
// A person is an option for a position on a date when ALL of:
//   1. their list row is eligible;
//   2. they have SUBMITTED an availability answer for the rotation with
//      can_serve = true (a seeded stub has submitted_at NULL and does not count,
//      even though can_serve defaults to true);
//   3. that weekday is in available_days;
//   4. no away range covers the date;
//   5. they are cleared for the position: signed_off or in_training on the
//      position's mapped seat (prayer_room_qualifications, linked users only)
//      OR the position is in their cleared_positions.

import { CLEARING_QUAL_STATES, type QualState } from "./constants";
import { isAwayOn, weekdayOf } from "./dates";

export type CandidatePerson = {
  id: string;
  user_id: string | null;
  display_name: string;
  eligible: boolean;
  evaluation_level: string | null;
  cleared_positions: string[];
  current_team: string | null;
};
export type CandidateAvailability = {
  person_id: string;
  can_serve: boolean;
  available_days: string[];
  positions: string[];
  away_ranges: unknown;
  frequency: string | null;
  current_team?: string | null;
  submitted_at: string | null;
};
export type Position = { id: string; label: string; seat_type_id: string; is_optional: boolean; sort_order: number };
/** user_id → seat_type_id → state */
export type QualMap = Map<string, Map<string, QualState>>;

export type ClearedVia = "cleared_positions" | "signed_off" | "in_training";

export type Candidate = {
  person_id: string;
  display_name: string;
  evaluation_level: string | null;
  qualification: QualState | null;
  cleared_via: ClearedVia;
  /** The person offered this position on their form. */
  offered_position: boolean;
  frequency: string | null;
  current_team: string | null;
};

export function buildQualMap(rows: { user_id: string; seat_type_id: string; state: string }[]): QualMap {
  const m: QualMap = new Map();
  for (const r of rows) {
    if (!m.has(r.user_id)) m.set(r.user_id, new Map());
    m.get(r.user_id)!.set(r.seat_type_id, r.state as QualState);
  }
  return m;
}

export function qualificationFor(person: Pick<CandidatePerson, "user_id">, position: Position, quals: QualMap): QualState | null {
  if (!person.user_id) return null;
  return quals.get(person.user_id)?.get(position.seat_type_id) ?? "not_evaluated";
}

export function clearedVia(person: CandidatePerson, position: Position, quals: QualMap): ClearedVia | null {
  const q = qualificationFor(person, position, quals);
  if (q && (CLEARING_QUAL_STATES as readonly string[]).includes(q)) return q as ClearedVia;
  if ((person.cleared_positions ?? []).includes(position.id)) return "cleared_positions";
  return null;
}

/** Seat qualifications mapped onto prayer-set positions, for the eligible list. */
export function positionQualifications(
  person: Pick<CandidatePerson, "user_id">,
  positions: Position[],
  quals: QualMap
): Record<string, QualState> {
  const out: Record<string, QualState> = {};
  if (!person.user_id) return out;
  for (const p of positions) out[p.id] = qualificationFor(person, p, quals) ?? "not_evaluated";
  return out;
}

export function candidatesFor(args: {
  date: string;
  position: Position;
  people: CandidatePerson[];
  availabilityByPerson: Map<string, CandidateAvailability>;
  quals: QualMap;
  /** person ids to leave out (sub finder: already on a set that date). */
  exclude?: ReadonlySet<string>;
}): Candidate[] {
  const weekday = weekdayOf(args.date);
  const out: Candidate[] = [];
  for (const p of args.people) {
    if (!p.eligible) continue;
    if (args.exclude?.has(p.id)) continue;
    const a = args.availabilityByPerson.get(p.id);
    if (!a || !a.submitted_at || !a.can_serve) continue;
    if (!(a.available_days ?? []).includes(weekday)) continue;
    if (isAwayOn(a.away_ranges, args.date)) continue;
    const via = clearedVia(p, args.position, args.quals);
    if (!via) continue;
    out.push({
      person_id: p.id,
      display_name: p.display_name,
      evaluation_level: p.evaluation_level,
      qualification: qualificationFor(p, args.position, args.quals),
      cleared_via: via,
      offered_position: (a.positions ?? []).includes(args.position.id),
      frequency: a.frequency,
      current_team: a.current_team ?? p.current_team,
    });
  }
  // People who offered the position first, then by name.
  return out.sort(
    (x, y) => Number(y.offered_position) - Number(x.offered_position) || x.display_name.localeCompare(y.display_name)
  );
}
