import { describe, expect, it } from "vitest";
import {
  parseAvailabilityFields,
  parseManagerSource,
  parsePersonFields,
  parseRotationCreate,
  parseRotationPatch,
  parseSlotPatch,
} from "./validate";

const ids = new Set(["worship_leader", "vocals", "keys", "md"]);

describe("prayer-set validation", () => {
  it("person: requires a name on create, normalises email, checks level and positions", () => {
    expect(parsePersonFields({}, ids, { requireName: true }).ok).toBe(false);
    const ok = parsePersonFields(
      { display_name: "  Lizaan  ", email: " Liz@Example.COM ", evaluation_level: "prayer_set", cleared_positions: ["vocals", "vocals"], user_id: null },
      ids,
      { requireName: true }
    );
    expect(ok).toEqual({
      ok: true,
      value: { display_name: "Lizaan", email: "liz@example.com", evaluation_level: "prayer_set", cleared_positions: ["vocals"], user_id: null },
    });
    expect(parsePersonFields({ evaluation_level: "expert" }, ids, { requireName: false }).ok).toBe(false);
    expect(parsePersonFields({ cleared_positions: ["drums"] }, ids, { requireName: false }).ok).toBe(false);
    expect(parsePersonFields({ user_id: "not-a-uuid" }, ids, { requireName: false }).ok).toBe(false);
  });

  it("person: a PATCH only carries the keys sent", () => {
    expect(parsePersonFields({ carry_over_notes: "steps back after week 4" }, ids, { requireName: false })).toEqual({
      ok: true,
      value: { carry_over_notes: "steps back after week 4" },
    });
  });

  it("rotation create: gate_enabled defaults to false", () => {
    const r = parseRotationCreate({ name: "Q1 2027", start_date: "2027-01-12", end_date: "2027-02-05", week1_colour: "blue" });
    expect(r.ok && r.value.gate_enabled).toBe(false);
    expect(parseRotationCreate({ name: "x", start_date: "2027-02-05", end_date: "2027-01-12" }).ok).toBe(false);
    expect(parseRotationCreate({ name: "x", start_date: "2027-01-12", end_date: "2027-01-30", week1_colour: "green" }).ok).toBe(false);
  });

  it("rotation patch: validates status and refuses an empty patch", () => {
    expect(parseRotationPatch({ status: "availability_open", gate_enabled: true })).toEqual({
      ok: true,
      value: { status: "availability_open", gate_enabled: true },
    });
    expect(parseRotationPatch({ status: "published" }).ok).toBe(false);
    expect(parseRotationPatch({}).ok).toBe(false);
    expect(parseRotationPatch({ reminder_days_before: [1, 3, 3] })).toEqual({ ok: true, value: { reminder_days_before: [3, 1] } });
  });

  it("availability: days are Tue–Fri, away ranges become daterange literals", () => {
    const a = parseAvailabilityFields(
      { can_serve: true, available_days: ["fri", "tue"], positions: ["keys"], away_ranges: [{ from: "2027-01-26", to: "2027-01-29" }] },
      ids
    );
    expect(a).toEqual({
      ok: true,
      value: { can_serve: true, available_days: ["tue", "fri"], positions: ["keys"], away_ranges: ["[2027-01-26,2027-01-29]"] },
    });
    expect(parseAvailabilityFields({ available_days: ["mon"] }, ids).ok).toBe(false);
    expect(parseAvailabilityFields({ away_ranges: [{ from: "2027-01-29", to: "2027-01-26" }] }, ids).ok).toBe(false);
  });

  it("manager source is slack, manual or jaden_override (never hub)", () => {
    expect(parseManagerSource("slack").ok).toBe(true);
    expect(parseManagerSource("jaden_override").ok).toBe(true);
    expect(parseManagerSource("hub").ok).toBe(false);
  });

  it("slot patch: person_id and/or is_open", () => {
    expect(parseSlotPatch({ is_open: true })).toEqual({ ok: true, value: { is_open: true } });
    expect(parseSlotPatch({ person_id: null })).toEqual({ ok: true, value: { person_id: null } });
    expect(parseSlotPatch({}).ok).toBe(false);
  });
});
