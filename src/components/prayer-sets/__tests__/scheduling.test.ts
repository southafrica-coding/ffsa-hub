import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPending, isExemptPath } from "../availability-gate";
import { csvUpdateBody } from "../csv-import";
import { buildRotationCreate, buildRotationPatch, type RotationPayloadDraft } from "../rotation-payload";
import type { Person, Rotation, RotationDate } from "../types";

// ── M1: rotation settings PATCH ────────────────────────────────────────────

const DATES: RotationDate[] = [
  { id: "d1", set_date: "2027-01-12", weekday: "tue", colour: "blue" },
  { id: "d2", set_date: "2027-01-13", weekday: "wed", colour: "red" }, // swapped by hand
  // week of 18 Jan left out (In-House Week)
  { id: "d3", set_date: "2027-01-26", weekday: "tue", colour: "blue" },
  { id: "d4", set_date: "2027-01-28", weekday: "thu", colour: "blue" },
];

const ORIGINAL = { week1_colour: "blue" as const, dates: DATES } satisfies Pick<Rotation, "week1_colour" | "dates">;

function draft(over: Partial<RotationPayloadDraft> = {}): RotationPayloadDraft {
  return {
    name: "Prayer Set Rotation Q1 2027",
    start_date: "2027-01-12",
    end_date: "2027-02-05",
    week1_colour: "blue",
    dates: DATES.map((d) => ({ ...d, on: true })),
    form_opens: "",
    form_closes: "2026-12-21",
    reminder_days_before: [1, 3],
    gate_enabled: false,
    status: "availability_open",
    ...over,
  };
}

describe("buildRotationPatch (M1)", () => {
  it("leaves out week1_colour and dates when only the gate is toggled", () => {
    const body = buildRotationPatch(ORIGINAL, draft({ gate_enabled: true }));
    expect(body).not.toHaveProperty("week1_colour");
    expect(body).not.toHaveProperty("dates");
    expect(body.gate_enabled).toBe(true);
  });

  it("leaves out week1_colour and dates on a rename", () => {
    const body = buildRotationPatch(ORIGINAL, draft({ name: "Renamed" }));
    expect(body).not.toHaveProperty("week1_colour");
    expect(body).not.toHaveProperty("dates");
    expect(body.name).toBe("Renamed");
  });

  it("sends week1_colour together with every kept date's explicit colour when week 1 colour changes", () => {
    const body = buildRotationPatch(ORIGINAL, draft({ week1_colour: "red" }));
    expect(body.week1_colour).toBe("red");
    expect(body.dates).toEqual([
      { date: "2027-01-12", colour: "blue" },
      { date: "2027-01-13", colour: "red" },
      { date: "2027-01-26", colour: "blue" },
      { date: "2027-01-28", colour: "blue" },
    ]);
  });

  it("keeps swapped colours when week 1 colour changes and the colours were flipped in the editor", () => {
    const flipped = DATES.map((d) => ({ ...d, colour: d.colour === "blue" ? ("red" as const) : ("blue" as const), on: true }));
    const body = buildRotationPatch(ORIGINAL, draft({ week1_colour: "red", dates: flipped }));
    expect(body.week1_colour).toBe("red");
    expect(body.dates?.map((d: { colour: string }) => d.colour)).toEqual(["red", "blue", "red", "red"]);
  });

  it("sends dates with explicit colours, without week1_colour, when only the dates changed", () => {
    const dates = DATES.map((d, i) => ({ ...d, on: i !== 3 }));
    const body = buildRotationPatch(ORIGINAL, draft({ dates }));
    expect(body).not.toHaveProperty("week1_colour");
    expect(body.dates).toEqual([
      { date: "2027-01-12", colour: "blue" },
      { date: "2027-01-13", colour: "red" },
      { date: "2027-01-26", colour: "blue" },
    ]);
  });

  it("treats a colour swap on one date as a date change", () => {
    const dates = DATES.map((d, i) => ({ ...d, colour: i === 0 ? ("red" as const) : d.colour, on: true }));
    const body = buildRotationPatch(ORIGINAL, draft({ dates }));
    expect(body).not.toHaveProperty("week1_colour");
    expect(body.dates?.[0]).toEqual({ date: "2027-01-12", colour: "red" });
  });

  it("create still sends week1_colour and the kept dates", () => {
    const body = buildRotationCreate(draft({ dates: DATES.map((d, i) => ({ ...d, on: i !== 1 })) }));
    expect(body.week1_colour).toBe("blue");
    expect(body.dates).toHaveLength(3);
    expect(body).not.toHaveProperty("status");
  });
});

// ── S3: CSV import ─────────────────────────────────────────────────────────

const PERSON: Person = {
  id: "p1",
  user_id: null,
  display_name: "Example Thandi M",
  email: "thandi@example.com",
  in_pco: false,
  eligible: true,
  evaluation_level: "prayer_set",
  cleared_positions: ["vocals", "keys"],
  current_team: "Blue Thursday",
  carry_over_notes: null,
};

describe("csvUpdateBody (S3)", () => {
  it("is empty when the row gives no level, positions or team", () => {
    expect(csvUpdateBody({ evaluation_level: null, cleared_positions: [], current_team: null }, PERSON)).toEqual({});
  });

  it("is empty when every given value matches what's stored", () => {
    expect(
      csvUpdateBody({ evaluation_level: "prayer_set", cleared_positions: ["keys", "vocals"], current_team: "Blue Thursday" }, PERSON)
    ).toEqual({});
  });

  it("only includes the fields that changed", () => {
    expect(
      csvUpdateBody({ evaluation_level: "ministry_night", cleared_positions: ["vocals", "keys"], current_team: "Blue Thursday" }, PERSON)
    ).toEqual({ evaluation_level: "ministry_night" });
    expect(csvUpdateBody({ evaluation_level: null, cleared_positions: ["bass"], current_team: null }, PERSON)).toEqual({
      cleared_positions: ["bass"],
    });
  });
});

// ── Gate: fetchPending fails open ──────────────────────────────────────────

describe("fetchPending", () => {
  afterEach(() => vi.unstubAllGlobals());

  const ID = "11111111-2222-3333-4444-555555555555";
  const respond = (status: number, body: string) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body, { status, headers: { "content-type": "application/json" } }))
    );

  it("returns the pending rotations on a well-formed 200", async () => {
    respond(200, JSON.stringify({ pending: [{ rotation_id: ID, rotation_name: "Q1 2027" }] }));
    const rows = await fetchPending();
    expect(rows).toHaveLength(1);
    expect(rows[0].rotation_id).toBe(ID);
  });

  it.each([401, 403, 404, 409, 500, 503])("fails open on HTTP %i", async (status) => {
    respond(status, JSON.stringify({ pending: [{ rotation_id: ID }] }));
    expect(await fetchPending()).toEqual([]);
  });

  it("fails open on malformed JSON", async () => {
    respond(200, "{not json");
    expect(await fetchPending()).toEqual([]);
  });

  it.each([
    ["a string", JSON.stringify("nope")],
    ["a number", "42"],
    ["null", "null"],
    ["an object without a list", JSON.stringify({ ok: true })],
    ["a list of the wrong items", JSON.stringify({ pending: [1, "x", { rotation_name: "no id" }] })],
    ["ids that aren't ids", JSON.stringify({ pending: [{ rotation_id: "../../x" }] })],
  ])("fails open on the wrong shape: %s", async (_label, body) => {
    respond(200, body);
    expect(await fetchPending()).toEqual([]);
  });

  it("fails open on a network error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      })
    );
    expect(await fetchPending()).toEqual([]);
  });

  it("fails open when the request is aborted", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("Aborted", "AbortError");
      })
    );
    expect(await fetchPending(new AbortController().signal)).toEqual([]);
  });
});

// ── Gate: exempt paths ─────────────────────────────────────────────────────

describe("isExemptPath", () => {
  it.each([
    "/prayer-room/scheduling/availability/11111111-2222-3333-4444-555555555555",
    "/prayer-room/scheduling/availability",
    "/auth/callback",
    "/auth",
    "/login",
    "/logout",
    "/onboarding",
    "/onboarding/family",
  ])("exempts %s", (p) => {
    expect(isExemptPath(p)).toBe(true);
  });

  it("exempts when the path is unknown, so the gate never blocks blind", () => {
    expect(isExemptPath(null)).toBe(true);
  });

  it.each([
    "/",
    "/prayer-room",
    "/prayer-room/scheduling",
    "/prayer-room/scheduling/availability-other",
    "/loginhelp",
    "/legal/terms",
    "/bookings",
  ])("does not exempt %s", (p) => {
    expect(isExemptPath(p)).toBe(false);
  });
});
