import { describe, expect, it } from "vitest";
import {
  emptyConnectDraft,
  emptyGuestDraft,
  normaliseZaMobile,
  PRAYER_MAX,
  toConnectBody,
  toGuestBody,
  validateConnect,
  validateGuest,
  type ConnectDraft,
  type GuestDraft,
} from "./connect-validate";

const KEYS = { token: "T".repeat(40), idempotencyKey: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };

describe("normaliseZaMobile", () => {
  it.each([
    ["082 555 0100", "+27825550100"],
    ["0825550100", "+27825550100"],
    ["82 555 0100", "+27825550100"],
    ["825550100", "+27825550100"],
    ["+27 82 555 0100", "+27825550100"],
    ["+27 (0)82 555 0100", "+27825550100"],
    ["0027825550100", "+27825550100"],
    ["27825550100", "+27825550100"],
    ["082-555-0100", "+27825550100"],
  ])("%s → %s", (input, e164) => {
    expect(normaliseZaMobile(input)).toEqual({ ok: true, e164 });
  });

  it("asks for a number when empty", () => {
    expect(normaliseZaMobile("   ")).toEqual({ ok: false, code: "missing_phone" });
  });

  it("says too short under 9 digits", () => {
    expect(normaliseZaMobile("082 555 010")).toEqual({ ok: false, code: "phone_too_short" });
  });

  it("refuses too long, letters and other countries", () => {
    expect(normaliseZaMobile("082 555 01000")).toEqual({ ok: false, code: "invalid_phone" });
    expect(normaliseZaMobile("082 555 O100")).toEqual({ ok: false, code: "invalid_phone" });
    expect(normaliseZaMobile("+44 7700 900123")).toEqual({ ok: false, code: "invalid_phone" });
  });
});

function adult(overrides: Partial<ConnectDraft> = {}): ConnectDraft {
  return { ...emptyConnectDraft(), firstName: " Lerato ", whatsapp: "082 555 0100", isAdult: "yes", consent: true, ...overrides };
}

function minor(overrides: Partial<ConnectDraft> = {}): ConnectDraft {
  return { ...emptyConnectDraft(), firstName: "Thabo", isAdult: "no", school: "Example High", ...overrides };
}

describe("validateConnect", () => {
  it("an empty card needs a name, a number, an age answer and consent", () => {
    expect(validateConnect(emptyConnectDraft())).toEqual({
      firstName: "missing_first_name",
      isAdult: "missing_age_answer",
      whatsapp: "missing_phone",
      consent: "missing_consent",
    });
  });

  it("a complete adult card passes", () => {
    expect(validateConnect(adult())).toEqual({});
  });

  it("under 18 needs a name and a school, not a number or consent", () => {
    expect(validateConnect(minor({ school: " " }))).toEqual({ school: "missing_school" });
    expect(validateConnect(minor())).toEqual({});
  });

  it("under 18: guardian name and number are both-or-neither, and the number must be valid", () => {
    expect(validateConnect(minor({ guardianName: "Mrs N." }))).toEqual({ guardianWhatsapp: "guardian_pair" });
    expect(validateConnect(minor({ guardianWhatsapp: "083 555 0101" }))).toEqual({ guardianName: "guardian_pair" });
    expect(validateConnect(minor({ guardianName: "Mrs N.", guardianWhatsapp: "12" }))).toEqual({ guardianWhatsapp: "phone_too_short" });
    expect(validateConnect(minor({ guardianName: "Mrs N.", guardianWhatsapp: "083 555 0101" }))).toEqual({});
  });
});

describe("toConnectBody", () => {
  it("returns null while there are errors", () => {
    expect(toConnectBody(emptyConnectDraft(), KEYS)).toBeNull();
  });

  it("builds HulcConnectAdultBody, with no campusId", () => {
    const body = toConnectBody(adult({ lastName: " M ", responses: ["gave_life", "gave_life"] }), KEYS);
    expect(body).toEqual({
      ...KEYS,
      isAdult: true,
      firstName: "Lerato",
      lastName: "M",
      whatsapp: "+27825550100",
      responses: ["gave_life"],
      prayerNeed: null,
      consent: true,
      website: "",
    });
  });

  it("only sends prayerNeed with need_prayer, capped at the contract's 2000", () => {
    expect(toConnectBody(adult({ prayerNeed: "exams" }), KEYS)).toMatchObject({ prayerNeed: null });
    const long = "x".repeat(PRAYER_MAX + 50);
    expect(toConnectBody(adult({ responses: ["need_prayer"], prayerNeed: long }), KEYS)).toMatchObject({
      prayerNeed: "x".repeat(2000),
    });
  });

  it("passes a filled honeypot through untouched (the server answers 201 and drops it)", () => {
    expect(toConnectBody(adult({ website: "spam" }), KEYS)).toMatchObject({ website: "spam" });
  });

  it("an under-18 body never carries their number, responses, prayer or consent", () => {
    const body = toConnectBody(
      minor({ whatsapp: "082 555 0100", responses: ["gave_life"], prayerNeed: "x", consent: true }),
      KEYS
    );
    expect(body).toEqual({
      ...KEYS,
      isAdult: false,
      firstName: "Thabo",
      lastName: null,
      school: "Example High",
      guardianName: null,
      guardianWhatsapp: null,
      guardianRelationship: null,
      website: "",
    });
  });

  it("under 18 with a guardian sends both, and the relationship", () => {
    expect(
      toConnectBody(minor({ guardianName: "Mrs N.", guardianWhatsapp: "083 555 0101", guardianRelationship: "guardian" }), KEYS)
    ).toMatchObject({ guardianName: "Mrs N.", guardianWhatsapp: "+27835550101", guardianRelationship: "guardian" });
  });

  it("a relationship with no guardian is dropped", () => {
    expect(toConnectBody(minor({ guardianRelationship: "parent" }), KEYS)).toMatchObject({ guardianRelationship: null });
  });
});

function guest(overrides: Partial<GuestDraft> = {}): GuestDraft {
  return { ...emptyGuestDraft(), firstName: "Sipho", whatsapp: "082 555 0100", consent: true, ...overrides };
}

describe("guest", () => {
  it("needs a name; with a number, a valid number and the host's consent tick", () => {
    expect(validateGuest(emptyGuestDraft())).toEqual({
      firstName: "missing_first_name",
      whatsapp: "missing_phone",
      consent: "missing_consent",
    });
    expect(validateGuest(guest({ whatsapp: "12" }))).toEqual({ whatsapp: "phone_too_short" });
    expect(validateGuest(guest())).toEqual({});
  });

  it("no-contact needs neither number nor consent, and drops any typed number", () => {
    const draft = guest({ noContact: true, consent: false });
    expect(validateGuest(draft)).toEqual({});
    expect(toGuestBody(draft, KEYS.idempotencyKey)).toMatchObject({ whatsapp: null });
  });

  it("builds HulcAddGuestBody (adults only: no age, no consent field)", () => {
    expect(toGuestBody(guest({ lastName: "D", responses: ["healed", "healed"] }), KEYS.idempotencyKey)).toEqual({
      idempotencyKey: KEYS.idempotencyKey,
      firstName: "Sipho",
      lastName: "D",
      whatsapp: "+27825550100",
      responses: ["healed"],
    });
  });
});
