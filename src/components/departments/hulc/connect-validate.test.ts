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

  it("under 18 with no guardian at all can still be sent (Lead decision 2 Dec: guardian optional)", () => {
    expect(validateConnect(minor())).toEqual({});
    expect(validateConnect(minor({ guardianName: "  ", guardianWhatsapp: " " }))).toEqual({});
  });

  it("under 18: any guardian detail needs both the guardian's name and WhatsApp number", () => {
    expect(validateConnect(minor({ guardianName: "Mrs N." }))).toEqual({ guardianWhatsapp: "missing_guardian_phone" });
    expect(validateConnect(minor({ guardianWhatsapp: "083 555 0101" }))).toEqual({ guardianName: "missing_guardian_name" });
    expect(validateConnect(minor({ guardianRelationship: "parent" }))).toEqual({
      guardianName: "missing_guardian_name",
      guardianWhatsapp: "missing_guardian_phone",
    });
    expect(validateConnect(minor({ guardianName: "Mrs N.", guardianWhatsapp: "12" }))).toEqual({ guardianWhatsapp: "phone_too_short" });
    expect(validateConnect(minor({ guardianName: "Mrs N.", guardianWhatsapp: "083 555 0101" }))).toEqual({});
  });

  it("under 18: the aware tick is never required, and on its own needs no guardian", () => {
    expect(validateConnect(minor({ guardianAware: false }))).toEqual({});
    expect(validateConnect(minor({ guardianAware: true }))).toEqual({});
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

  it("an under-18 body never carries their number, responses, prayer or consent, and no guardian keys when none was given", () => {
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
      website: "",
    });
    for (const key of ["guardianName", "guardianWhatsapp", "guardianRelationship", "guardianAware", "whatsapp", "consent"]) {
      expect(body).not.toHaveProperty(key);
    }
  });

  it("under 18 with a guardian sends the name, the number and the relationship", () => {
    expect(
      toConnectBody(minor({ guardianName: " Mrs  N. ", guardianWhatsapp: "083 555 0101", guardianRelationship: "guardian" }), KEYS)
    ).toEqual({
      ...KEYS,
      isAdult: false,
      firstName: "Thabo",
      lastName: null,
      school: "Example High",
      guardianName: "Mrs N.",
      guardianWhatsapp: "+27835550101",
      guardianRelationship: "guardian",
      website: "",
    });
  });

  it("the relationship is left out when not picked", () => {
    const body = toConnectBody(minor({ guardianName: "Mrs N.", guardianWhatsapp: "083 555 0101" }), KEYS);
    expect(body).not.toHaveProperty("guardianRelationship");
    expect(body).not.toHaveProperty("guardianAware");
  });

  it("guardianAware is sent only when ticked, and only as true", () => {
    expect(toConnectBody(minor({ guardianAware: true }), KEYS)).toMatchObject({ guardianAware: true });
    expect(toConnectBody(minor({ guardianAware: false }), KEYS)).not.toHaveProperty("guardianAware");
  });

  it("a partial guardian builds no body", () => {
    expect(toConnectBody(minor({ guardianName: "Mrs N." }), KEYS)).toBeNull();
    expect(toConnectBody(minor({ guardianRelationship: "parent" }), KEYS)).toBeNull();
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

  it("no-contact needs neither number nor consent, drops any typed number and email, and sends no consentConfirmed", () => {
    const draft = guest({ noContact: true, consent: false, email: "sipho@example.com" });
    expect(validateGuest(draft)).toEqual({});
    const body = toGuestBody(draft, KEYS.idempotencyKey);
    expect(body).toMatchObject({ whatsapp: null });
    expect(body).not.toHaveProperty("consentConfirmed");
    expect(body).not.toHaveProperty("email");
  });

  it("with a number, the consent tick is required and is sent as consentConfirmed: true", () => {
    expect(validateGuest(guest({ consent: false }))).toEqual({ consent: "missing_consent" });
    expect(toGuestBody(guest({ consent: false }), KEYS.idempotencyKey)).toBeNull();
    expect(toGuestBody(guest({ lastName: "D", responses: ["healed", "healed"] }), KEYS.idempotencyKey)).toEqual({
      idempotencyKey: KEYS.idempotencyKey,
      firstName: "Sipho",
      lastName: "D",
      whatsapp: "+27825550100",
      responses: ["healed"],
      consentConfirmed: true,
    });
  });

  it("email is optional, checked when given, and sent lower-case", () => {
    expect(validateGuest(guest({ email: "nope" }))).toEqual({ email: "invalid_email" });
    expect(toGuestBody(guest({ email: " Sipho@Example.com " }), KEYS.idempotencyKey)).toMatchObject({ email: "sipho@example.com" });
    expect(toGuestBody(guest(), KEYS.idempotencyKey)).not.toHaveProperty("email");
  });
});
