import { describe, expect, it } from "vitest";
import { buildQualMap, candidatesFor, type CandidateAvailability, type CandidatePerson, type Position } from "./candidates";

const keys: Position = { id: "keys", label: "Keys", seat_type_id: "keys", is_optional: false, sort_order: 40 };
const violin: Position = { id: "violin", label: "Violin", seat_type_id: "strings", is_optional: true, sort_order: 80 };

function person(id: string, over: Partial<CandidatePerson> = {}): CandidatePerson {
  return { id, user_id: null, display_name: id, eligible: true, evaluation_level: "prayer_set", cleared_positions: ["keys"], current_team: null, ...over };
}
function avail(person_id: string, over: Partial<CandidateAvailability> = {}): CandidateAvailability {
  return {
    person_id,
    can_serve: true,
    available_days: ["tue", "wed", "thu", "fri"],
    positions: ["keys"],
    away_ranges: [],
    frequency: "once a week",
    submitted_at: "2027-01-01T00:00:00Z",
    ...over,
  };
}

const DATE = "2027-01-12"; // a Tuesday

describe("grid / sub finder candidates", () => {
  it("applies every filter", () => {
    const people = [
      person("ok"),
      person("ineligible", { eligible: false }),
      person("cannot", {}),
      person("stub", {}),
      person("not-tuesday"),
      person("away"),
      person("not-cleared", { cleared_positions: [] }),
      person("no-answer"),
    ];
    const a = new Map<string, CandidateAvailability>([
      ["ok", avail("ok")],
      ["ineligible", avail("ineligible")],
      ["cannot", avail("cannot", { can_serve: false })],
      // A seeded pending row: can_serve defaults to true but was never submitted.
      ["stub", avail("stub", { submitted_at: null })],
      ["not-tuesday", avail("not-tuesday", { available_days: ["wed"] })],
      ["away", avail("away", { away_ranges: ["[2027-01-10,2027-01-14)"] })],
      ["not-cleared", avail("not-cleared")],
    ]);
    const out = candidatesFor({ date: DATE, position: keys, people, availabilityByPerson: a, quals: new Map() });
    expect(out.map((c) => c.person_id)).toEqual(["ok"]);
    expect(out[0]).toMatchObject({ cleared_via: "cleared_positions", evaluation_level: "prayer_set", offered_position: true });
  });

  it("clears via the mapped seat (signed_off / in_training), not not_evaluated", () => {
    const people = [
      person("signed", { user_id: "u1", cleared_positions: [] }),
      person("training", { user_id: "u2", cleared_positions: [] }),
      person("none", { user_id: "u3", cleared_positions: [] }),
    ];
    const a = new Map(people.map((p) => [p.id, avail(p.id, { positions: [] })]));
    const quals = buildQualMap([
      { user_id: "u1", seat_type_id: "strings", state: "signed_off" },
      { user_id: "u2", seat_type_id: "strings", state: "in_training" },
      { user_id: "u3", seat_type_id: "strings", state: "not_evaluated" },
    ]);
    const out = candidatesFor({ date: DATE, position: violin, people, availabilityByPerson: a, quals });
    expect(out.map((c) => [c.person_id, c.cleared_via, c.qualification])).toEqual([
      ["signed", "signed_off", "signed_off"],
      ["training", "in_training", "in_training"],
    ]);
  });

  it("excludes people already on a set that date (sub finder)", () => {
    const people = [person("a"), person("b")];
    const a = new Map(people.map((p) => [p.id, avail(p.id)]));
    const out = candidatesFor({ date: DATE, position: keys, people, availabilityByPerson: a, quals: new Map(), exclude: new Set(["a"]) });
    expect(out.map((c) => c.person_id)).toEqual(["b"]);
  });
});
