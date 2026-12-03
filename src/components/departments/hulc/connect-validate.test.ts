import { describe, expect, it } from "vitest";
import { normalizePhoneE164 } from "@/lib/phone";
import {
  emptyConnectDraft,
  emptyGuestDraft,
  normaliseWhatsapp,
  PRAYER_MAX,
  toConnectBody,
  toGuestBody,
  validateConnect,
  validateGuest,
  type ConnectDraft,
  type GuestDraft,
  HULC_REASON_MAX,
  reasonFieldError,
  reasonServerCode,
} from "./connect-validate";

const KEYS = { token: "T".repeat(40), turnstileToken: "turnstile-test-token" };
const GUEST_KEY = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("normaliseWhatsapp (Backend's rule: src/lib/hulc/connect.ts + normalizePhoneE164)", () => {
  it.each([
    ["082 555 0100", "+27825550100"],
    ["0825550100", "+27825550100"],
    ["82 555 0100", "+27825550100"],
    ["825550100", "+27825550100"],
    ["+27 82 555 0100", "+27825550100"],
    ["27825550100", "+27825550100"],
    ["082-555-0100", "+27825550100"],
    // Any country, typed with +
    ["+44 7911 123456", "+447911123456"],
    ["+254 712 345678", "+254712345678"],
    ["+1 202 555 0143", "+12025550143"],
  ])("%s → %s", (input, e164) => {
    expect(normaliseWhatsapp(input)).toEqual({ ok: true, e164 });
  });

  it("asks for a number when empty", () => {
    expect(normaliseWhatsapp("   ")).toEqual({ ok: false, code: "missing_phone" });
  });

  it("says too short for a few digits", () => {
    expect(normaliseWhatsapp("12")).toEqual({ ok: false, code: "phone_too_short" });
  });

  it("refuses what the server refuses: over 40 characters, or not a real number", () => {
    expect(normaliseWhatsapp(`+27 82 555 0100${" ".repeat(30)}1`)).toEqual({ ok: false, code: "invalid_phone" });
    expect(normaliseWhatsapp("+999 123 456 789")).toEqual({ ok: false, code: "invalid_phone" });
  });

  it("agrees with Backend's normalizePhoneE164 on every input, never stricter", () => {
    const inputs = [
      "082 555 0100",
      "+27 (0)82 555 0100",
      "0027825550100",
      "+44 7911 123456",
      "+44 7700 900123",
      "07911 123456",
      "+61 412 345 678",
      "082 555 010",
      "082 555 01000",
      "abc",
      "+999 123 456 789",
      "270825550100",
    ];
    for (const input of inputs) {
      const server = normalizePhoneE164(input.trim());
      const client = normaliseWhatsapp(input);
      expect(client.ok ? client.e164 : null, input).toBe(server);
    }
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

  it("the guardian's and the adult's numbers may be from any country (as the server allows)", () => {
    expect(validateConnect(minor({ guardianName: "Mrs N.", guardianWhatsapp: "+44 7911 123456" }))).toEqual({});
    expect(validateConnect(adult({ whatsapp: "+254 712 345678" }))).toEqual({});
    const body = toConnectBody(minor({ guardianName: "Mrs N.", guardianWhatsapp: "+44 7911 123456" }), KEYS);
    expect(body).toMatchObject({ guardianWhatsapp: "+447911123456" });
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

  it("returns null with no Turnstile token, and never carries an idempotencyKey", () => {
    expect(toConnectBody(adult(), { ...KEYS, turnstileToken: "" })).toBeNull();
    const body = toConnectBody(adult(), KEYS);
    expect(body).toMatchObject({ turnstileToken: "turnstile-test-token" });
    expect(body).not.toHaveProperty("idempotencyKey");
    expect(toConnectBody(minor(), KEYS)).not.toHaveProperty("idempotencyKey");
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
    const body = toGuestBody(draft, GUEST_KEY);
    expect(body).toMatchObject({ whatsapp: null });
    expect(body).not.toHaveProperty("consentConfirmed");
    expect(body).not.toHaveProperty("email");
  });

  it("with a number, the consent tick is required and is sent as consentConfirmed: true", () => {
    expect(validateGuest(guest({ consent: false }))).toEqual({ consent: "missing_consent" });
    expect(toGuestBody(guest({ consent: false }), GUEST_KEY)).toBeNull();
    expect(toGuestBody(guest({ lastName: "D", responses: ["healed", "healed"] }), GUEST_KEY)).toEqual({
      idempotencyKey: GUEST_KEY,
      firstName: "Sipho",
      lastName: "D",
      whatsapp: "+27825550100",
      responses: ["healed"],
      consentConfirmed: true,
    });
  });

  it("email is optional, checked when given, and sent lower-case", () => {
    expect(validateGuest(guest({ email: "nope" }))).toEqual({ email: "invalid_email" });
    expect(toGuestBody(guest({ email: " Sipho@Example.com " }), GUEST_KEY)).toMatchObject({ email: "sipho@example.com" });
    expect(toGuestBody(guest(), GUEST_KEY)).not.toHaveProperty("email");
  });
});

describe("confirm / attach reason", () => {
  it("blank (incl. spaces) and over 500 are caught on the phone; 500 is fine", () => {
    expect(HULC_REASON_MAX).toBe(500);
    expect(reasonFieldError("")).toBe("missing_reason_text");
    expect(reasonFieldError("   \n ")).toBe("missing_reason_text");
    expect(reasonFieldError("a".repeat(501))).toBe("reason_too_long");
    expect(reasonFieldError(` ${"a".repeat(500)} `)).toBeUndefined();
    expect(reasonFieldError("She asked again")).toBeUndefined();
  });

  it("a server 400 invalid_input reads as the reason; other codes pass through", () => {
    expect(reasonServerCode("invalid_input")).toBe("check_reason");
    expect(reasonServerCode("forbidden")).toBe("forbidden");
    expect(reasonServerCode("not_found")).toBe("not_found");
  });
});
