import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mocks only: the admin client, the rate limiter, the CRM upsert and Data's
// store functions. No database.
const store = vi.hoisted(() => ({
  resolveConnectLink: vi.fn(),
  getCampus: vi.fn(),
  activeConsentText: vi.fn(),
  captureKeySeen: vi.fn(),
  personByWhatsapp: vi.fn(),
  capturedSince: vi.fn(),
  capturePerson: vi.fn(),
  reopenOptedOut: vi.fn(),
}));
vi.mock("@/lib/hulc/store", () => store);
vi.mock("./store", () => store);

const upsert = vi.hoisted(() => ({ upsertContactWithDedup: vi.fn() }));
vi.mock("@/services/contact-upsert", () => upsert);

const admin = vi.hoisted(() => ({ createAdminClient: vi.fn(() => ({ fake: "admin" })) }));
vi.mock("@/lib/supabase/admin", () => admin);

const limiter = vi.hoisted(() => ({ hit: vi.fn() }));
vi.mock("@/lib/rate-limit", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/rate-limit")>();
  return { ...actual, getRateLimiter: () => limiter };
});

import { HULC_MINOR_GUARDIAN_AWARE_WORDING, honeypotTripped, parseConnectBody, submitHulcConnect } from "./connect";
import { POST } from "@/app/api/hulc/connect/route";

const TOKEN = "tok_abcdefghijklmnopqrstuvwxyz012345";
const CAMPUS = "11111111-1111-4111-8111-111111111111";
const OTHER_CAMPUS = "22222222-2222-4222-8222-222222222222";
const REGION = "33333333-3333-4333-8333-333333333333";
const KEY = "44444444-4444-4444-8444-444444444444";

const adultBody = (extra: Record<string, unknown> = {}) => ({
  token: TOKEN,
  idempotencyKey: KEY,
  isAdult: true,
  firstName: "Lerato",
  lastName: "Mokoena",
  whatsapp: "+27825550101",
  email: "lerato@example.com",
  responses: ["gave_life", "need_prayer"],
  prayerNeed: "For my family",
  consent: true,
  ...extra,
});

const minorBody = (extra: Record<string, unknown> = {}) => ({
  token: TOKEN,
  idempotencyKey: KEY,
  isAdult: false,
  firstName: "Sipho",
  school: "Parktown Boys",
  ...extra,
});

const minorWithGuardian = (extra: Record<string, unknown> = {}) =>
  minorBody({ guardianName: "Mrs Dlamini", guardianWhatsapp: "+27825550199", guardianAware: true, ...extra });

const ok = <T>(data: T) => ({ data, error: null });

beforeEach(() => {
  vi.stubEnv("HULC_CONNECT_CARD_LIVE", "true");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-role-key");
  limiter.hit.mockResolvedValue({ allowed: true, remaining: 5, resetAt: new Date(Date.now() + 60_000) });
  store.resolveConnectLink.mockResolvedValue(ok({ campus_id: CAMPUS, region_id: REGION, night_id: "night-1", accepting: true }));
  store.getCampus.mockResolvedValue(ok(null));
  store.activeConsentText.mockResolvedValue(ok({ id: "consent-1", body: "We may WhatsApp you about HULC." }));
  store.captureKeySeen.mockResolvedValue(ok(false));
  store.personByWhatsapp.mockResolvedValue(ok(null));
  store.capturedSince.mockResolvedValue(ok(false));
  store.capturePerson.mockResolvedValue(ok({ person_id: "p1", outcome: "created" }));
  upsert.upsertContactWithDedup.mockResolvedValue(ok({ action: "created", contactId: "contact-1" }));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const payload = () => store.capturePerson.mock.calls[0]?.[1];

describe("submitHulcConnect: flag", () => {
  it("is card_closed (404) unless HULC_CONNECT_CARD_LIVE is exactly 'true'", async () => {
    for (const value of ["", "false", "TRUE", "1", " true"]) {
      vi.stubEnv("HULC_CONNECT_CARD_LIVE", value);
      const result = await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" });
      expect(result).toMatchObject({ ok: false, status: 404, body: { code: "card_closed" } });
    }
    expect(limiter.hit).not.toHaveBeenCalled();
    expect(store.capturePerson).not.toHaveBeenCalled();
  });

  it("the route answers 404 card_closed before reading the body", async () => {
    vi.stubEnv("HULC_CONNECT_CARD_LIVE", "");
    const request = new Request("https://hub.test/api/hulc/connect", { method: "POST", body: JSON.stringify(adultBody()) });
    const text = vi.spyOn(request, "text");
    const res = await POST(request);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "card_closed" });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(text).not.toHaveBeenCalled();
  });
});

describe("submitHulcConnect: honeypot and validation", () => {
  it("a filled honeypot looks like success and stores nothing", async () => {
    expect(honeypotTripped({ website: "x" })).toBe(true);
    expect(honeypotTripped({ website: "  " })).toBe(false);
    const result = await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody({ website: "spam.example" }), ip: "1.2.3.4" });
    expect(result).toEqual({ ok: true });
    expect(limiter.hit).not.toHaveBeenCalled();
    expect(store.capturePerson).not.toHaveBeenCalled();
    expect(upsert.upsertContactWithDedup).not.toHaveBeenCalled();
  });

  it("asks for the age question first", () => {
    const result = parseConnectBody({ ...adultBody(), isAdult: undefined });
    expect(result).toMatchObject({ ok: false, status: 400, body: { code: "invalid_input", fieldErrors: { isAdult: expect.any(String) } } });
  });

  it("an adult needs a first name, a WhatsApp number and consent", () => {
    const result = parseConnectBody(adultBody({ firstName: "", whatsapp: "not a number", consent: false }));
    expect(result).toMatchObject({ ok: false, status: 400 });
    const fieldErrors = (result as unknown as { body: { fieldErrors: Record<string, string> } }).body.fieldErrors;
    expect(Object.keys(fieldErrors).sort()).toEqual(["consent", "firstName", "whatsapp"]);
  });

  it("rejects an unknown response and a bad email", () => {
    expect(parseConnectBody(adultBody({ responses: ["joined_cult"] }))).toMatchObject({ body: { fieldErrors: { responses: expect.any(String) } } });
    expect(parseConnectBody(adultBody({ email: "nope@nodot" }))).toMatchObject({ body: { fieldErrors: { email: expect.any(String) } } });
  });

  it("an under-18 needs a school; guardian name, WhatsApp and the aware tick are each optional (PROVISIONAL, Lead correction 2 Dec)", () => {
    expect(parseConnectBody(minorBody({ school: "" }))).toMatchObject({ body: { fieldErrors: { school: expect.any(String) } } });
    expect(parseConnectBody(minorBody())).toMatchObject({ ok: true, value: { kind: "minor", guardianWhatsapp: null } });
    expect(parseConnectBody(minorBody({ guardianAware: true }))).toMatchObject({
      ok: true,
      value: { kind: "minor", data: { guardianAware: true }, guardianWhatsapp: null },
    });
    expect(parseConnectBody(minorBody({ guardianAware: false }))).toMatchObject({ ok: true, value: { kind: "minor", guardianWhatsapp: null } });
    expect(parseConnectBody(minorBody({ guardianAware: "true" }))).toMatchObject({ body: { fieldErrors: { guardianAware: expect.any(String) } } });
  });

  it("if any guardian detail is given, a name and a WhatsApp number are both required (no guardian email column)", () => {
    expect(parseConnectBody(minorBody({ guardianName: "Mrs Dlamini" }))).toMatchObject({
      body: { fieldErrors: { guardianWhatsapp: expect.any(String) } },
    });
    expect(parseConnectBody(minorBody({ guardianWhatsapp: "+27825550199" }))).toMatchObject({
      body: { fieldErrors: { guardianName: expect.any(String) } },
    });
    expect(parseConnectBody(minorBody({ guardianRelationship: "parent" }))).toMatchObject({
      body: { fieldErrors: { guardianName: expect.any(String), guardianWhatsapp: expect.any(String) } },
    });
    expect(parseConnectBody(minorBody({ guardianName: "Mrs Dlamini", guardianWhatsapp: "12" }))).toMatchObject({
      body: { fieldErrors: { guardianWhatsapp: expect.any(String) } },
    });
    expect(parseConnectBody(minorWithGuardian({ guardianAware: undefined }))).toMatchObject({
      ok: true,
      value: { kind: "minor", data: { guardianName: "Mrs Dlamini" }, guardianWhatsapp: "+27825550199" },
    });
  });

  it("an invalid body never reaches the rate limiter or the database", async () => {
    const result = await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody({ token: "short" }), ip: "1.2.3.4" });
    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(limiter.hit).not.toHaveBeenCalled();
    expect(admin.createAdminClient).not.toHaveBeenCalled();
  });
});

describe("submitHulcConnect: rate limits", () => {
  it("token first: a valid link counts per link (200), per IP + link (60), then globally (1000); never the raw IP or token", async () => {
    const result = await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" });
    expect(result).toEqual({ ok: true });
    expect(store.resolveConnectLink.mock.invocationCallOrder[0]!).toBeLessThan(limiter.hit.mock.invocationCallOrder[0]!);
    const calls = limiter.hit.mock.calls.map((c) => [c[0], c[1].limit]);
    expect(calls[0]![0]).toMatch(/^hulc:connect:link:[A-Za-z0-9_-]{43}$/);
    expect(calls[0]![1]).toBe(200);
    expect(calls[1]![0]).toMatch(/^hulc:connect:ip:[A-Za-z0-9_-]{43}:[A-Za-z0-9_-]{43}$/);
    expect(calls[1]![1]).toBe(60);
    expect(calls[2]).toEqual(["hulc:connect:global", 1000]);
    expect(JSON.stringify(calls)).not.toContain("1.2.3.4");
    expect(JSON.stringify(calls)).not.toContain(TOKEN);

    limiter.hit.mockResolvedValueOnce({ allowed: false, remaining: 0, resetAt: new Date(Date.now() + 90_000) });
    const limited = await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" });
    expect(limited).toMatchObject({ ok: false, status: 429, body: { code: "rate_limited" } });
    expect(Number((limited as { headers: Record<string, string> }).headers["Retry-After"])).toBeGreaterThan(0);
  });

  it("a full room on one IP: 60 cards through the backstop, not 8", async () => {
    const counts = new Map<string, number>();
    limiter.hit.mockImplementation(async (key: string, opts: { limit: number }) => {
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return { allowed: n <= opts.limit, remaining: Math.max(0, opts.limit - n), resetAt: new Date(Date.now() + 60_000) };
    });
    for (let i = 0; i < 60; i++) {
      expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody({ idempotencyKey: crypto.randomUUID() }), ip: "10.0.0.1" })).toEqual({ ok: true });
    }
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody({ idempotencyKey: crypto.randomUUID() }), ip: "10.0.0.1" })).toMatchObject({ status: 429 });
  });

  it("junk tokens never touch the link or global buckets, so they can't close a real card", async () => {
    store.resolveConnectLink.mockResolvedValue(ok(null));
    for (let i = 0; i < 5; i++) {
      expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "6.6.6.6" })).toMatchObject({ body: { code: "card_closed" } });
    }
    const keys = limiter.hit.mock.calls.map((c) => c[0] as string);
    expect(keys.every((k) => k.startsWith("hulc:connect:badtoken:"))).toBe(true);
    expect(limiter.hit.mock.calls[0]![1].limit).toBe(20);
    expect(store.capturePerson).not.toHaveBeenCalled();

    limiter.hit.mockResolvedValueOnce({ allowed: false, remaining: 0, resetAt: new Date(Date.now() + 60_000) });
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "6.6.6.6" })).toMatchObject({ status: 429 });
  });

  it("never stores the IP", async () => {
    await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "198.51.100.7" });
    expect(JSON.stringify(payload())).not.toContain("198.51.100.7");
  });

  it("is a server error (not a silent pass) with no service key", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    const result = await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" });
    expect(result).toMatchObject({ ok: false, status: 500, body: { code: "server_error" } });
    expect(store.capturePerson).not.toHaveBeenCalled();
  });
});

describe("submitHulcConnect: token, campus, dedupe", () => {
  it("an unknown or closed token is card_closed", async () => {
    store.resolveConnectLink.mockResolvedValueOnce(ok(null));
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" })).toMatchObject({ status: 404, body: { code: "card_closed" } });
    store.resolveConnectLink.mockResolvedValueOnce(ok({ campus_id: CAMPUS, region_id: REGION, night_id: null, accepting: false }));
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" })).toMatchObject({ status: 404, body: { code: "card_closed" } });
    expect(store.capturePerson).not.toHaveBeenCalled();
  });

  it("a picked campus must be in the token's region", async () => {
    store.getCampus.mockResolvedValueOnce(ok({ id: OTHER_CAMPUS, name: "Elsewhere", region_id: "other-region", is_active: true }));
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody({ campusId: OTHER_CAMPUS }), ip: "1.2.3.4" })).toMatchObject({
      status: 400,
      body: { fieldErrors: { campusId: expect.any(String) } },
    });
    store.getCampus.mockResolvedValueOnce(ok({ id: OTHER_CAMPUS, name: "Nearby", region_id: REGION, is_active: true }));
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody({ campusId: OTHER_CAMPUS }), ip: "1.2.3.4" })).toEqual({ ok: true });
    expect(payload().campusId).toBe(OTHER_CAMPUS);
    // The link's night is on the link's campus: a picked campus gets no night (#844 review N5).
    expect(payload().nightId).toBeNull();
  });

  it("a repeated idempotency key is ok and stores nothing new", async () => {
    store.captureKeySeen.mockResolvedValueOnce(ok(true));
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" })).toEqual({ ok: true });
    expect(store.capturePerson).not.toHaveBeenCalled();
    expect(upsert.upsertContactWithDedup).not.toHaveBeenCalled();
  });

  it("no active consent text (wording pending POPIA) keeps the card closed", async () => {
    store.activeConsentText.mockResolvedValueOnce(ok(null));
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" })).toMatchObject({
      status: 404,
      body: { code: "card_closed" },
    });
    expect(store.capturePerson).not.toHaveBeenCalled();
  });

  it("the same number on the same campus within 10 minutes is ok and stores nothing new", async () => {
    store.personByWhatsapp.mockResolvedValueOnce(ok({ id: "known", owner_user_id: null, contact_id: "c9" }));
    store.capturedSince.mockResolvedValueOnce(ok(true));
    const now = Date.parse("2026-12-02T19:00:00Z");
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4", now })).toEqual({ ok: true });
    expect(store.personByWhatsapp).toHaveBeenCalledWith(expect.anything(), "+27825550101");
    expect(store.capturedSince).toHaveBeenCalledWith(expect.anything(), "known", CAMPUS, "2026-12-02T18:50:00.000Z");
    expect(store.capturePerson).not.toHaveBeenCalled();
  });

  it("a known number later on is a new capture on the same person, with no new CRM row", async () => {
    store.personByWhatsapp.mockResolvedValueOnce(ok({ id: "known", owner_user_id: "owner", contact_id: "c9" }));
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" })).toEqual({ ok: true });
    expect(payload()).toMatchObject({ existingPersonId: "known", contactId: null });
    expect(upsert.upsertContactWithDedup).not.toHaveBeenCalled();
  });

  it("a known person on another campus: their campus is passed for placement (no night there)", async () => {
    store.personByWhatsapp.mockResolvedValueOnce(ok({ id: "known", owner_user_id: "owner", contact_id: "c9", campus_id: OTHER_CAMPUS, opted_out_at: null }));
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" })).toEqual({ ok: true });
    expect(payload()).toMatchObject({ existingPersonId: "known", existingCampusId: OTHER_CAMPUS, nightId: "night-1" });
    expect(store.capturedSince.mock.calls[0]![2]).toBe(OTHER_CAMPUS);
  });

  it("an opted-out person resubmitting with consent: new self-consent, the opt-out is reversed after the capture (PROVISIONAL)", async () => {
    store.personByWhatsapp.mockResolvedValueOnce(ok({ id: "known", owner_user_id: "owner", contact_id: "c9", campus_id: CAMPUS, opted_out_at: "2026-11-01T00:00:00Z" }));
    store.capturePerson.mockResolvedValueOnce(ok({ person_id: "known", outcome: "matched" }));
    store.reopenOptedOut.mockResolvedValueOnce(ok(true));
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" })).toEqual({ ok: true });
    expect(payload()).toMatchObject({ consent: { textId: "consent-1" } });
    expect(store.reopenOptedOut).toHaveBeenCalledWith(expect.anything(), "known");
    expect(store.capturePerson.mock.invocationCallOrder[0]!).toBeLessThan(store.reopenOptedOut.mock.invocationCallOrder[0]!);
  });

  it("a failed reopen (e.g. owner at cap, HU001) still answers ok; the card is saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    store.personByWhatsapp.mockResolvedValueOnce(ok({ id: "known", owner_user_id: "owner", contact_id: null, campus_id: CAMPUS, opted_out_at: "2026-11-01T00:00:00Z" }));
    store.capturePerson.mockResolvedValueOnce(ok({ person_id: "known", outcome: "matched" }));
    store.reopenOptedOut.mockResolvedValueOnce({ data: null, error: { code: "HU001" } });
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" })).toEqual({ ok: true });
  });

  it("not opted out: no reopen", async () => {
    await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" });
    expect(store.reopenOptedOut).not.toHaveBeenCalled();
  });

  it("a field the database refuses for a minor (HU005) is invalid input", async () => {
    store.capturePerson.mockResolvedValueOnce({ data: null, error: { code: "HU005", message: "minor_field_not_allowed" } });
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" })).toMatchObject({ status: 400 });
  });

  it("a database failure is a 500 with no database text", async () => {
    store.capturePerson.mockResolvedValueOnce({ data: null, error: { code: "XX000", message: "relation hulc_people secret detail" } });
    const result = await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" });
    expect(result).toMatchObject({ ok: false, status: 500, body: { code: "server_error" } });
    expect(JSON.stringify(result)).not.toContain("secret detail");
  });
});

describe("submitHulcConnect: what is stored", () => {
  it("an adult goes to the CRM with name and contact details only, and no label", async () => {
    await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" });
    expect(upsert.upsertContactWithDedup).toHaveBeenCalledTimes(1);
    const input = upsert.upsertContactWithDedup.mock.calls[0]![1];
    expect(input.labelId).toBeNull();
    expect(input.source).toBe("hulc:connect");
    expect(input.contact).toEqual({ first_name: "Lerato", last_name: "Mokoena", phone: "+27825550101", email: "lerato@example.com" });
    expect(JSON.stringify(input)).not.toMatch(/gave_life|prayer|family/i);
    expect(payload()).toMatchObject({
      source: "connect_card",
      isMinor: false,
      contactId: "contact-1",
      whatsappE164: "+27825550101",
      email: "lerato@example.com",
      responses: ["gave_life", "need_prayer"],
      prayerNeed: "For my family",
      consent: { textId: "consent-1", wording: "We may WhatsApp you about HULC." },
      nightId: "night-1",
      actorUserId: null,
      existingPersonId: null,
    });
  });

  it("keeps prayer text only when 'Need prayer' was ticked", async () => {
    await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody({ responses: ["healed"] }), ip: "1.2.3.4" });
    expect(payload().prayerNeed).toBeNull();
  });

  it("a CRM failure still captures the card, without a contact id", async () => {
    upsert.upsertContactWithDedup.mockResolvedValueOnce({ data: null, error: { code: "23503" } });
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" })).toEqual({ ok: true });
    expect(payload().contactId).toBeNull();
  });

  it("an under-18 is not written to the CRM; the guardian stays on the HULC record", async () => {
    const result = await submitHulcConnect({
      adminClient: admin.createAdminClient,
      body: minorWithGuardian({ responses: ["gave_life"], prayerNeed: "x" }),
      ip: "1.2.3.4",
    });
    expect(result).toEqual({ ok: true });
    expect(upsert.upsertContactWithDedup).not.toHaveBeenCalled();
    expect(store.personByWhatsapp).not.toHaveBeenCalled();
    expect(payload()).toMatchObject({
      isMinor: true,
      whatsappE164: null,
      email: null,
      schoolName: "Parktown Boys",
      guardianName: "Mrs Dlamini",
      guardianWhatsappE164: "+27825550199",
      responses: [],
      prayerNeed: null,
      contactId: null,
      consent: null,
      awarenessWording: HULC_MINOR_GUARDIAN_AWARE_WORDING,
    });
    expect(HULC_MINOR_GUARDIAN_AWARE_WORDING).toMatch(/PLACEHOLDER/);
  });

  it("an under-18 with no guardian contact is still saved, with no awareness wording", async () => {
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: minorBody(), ip: "1.2.3.4" })).toEqual({ ok: true });
    expect(payload()).toMatchObject({
      isMinor: true,
      guardianName: null,
      guardianWhatsappE164: null,
      awarenessWording: null,
      consent: null,
      contactId: null,
    });
  });

  it("the aware tick without a contact still snapshots the placeholder wording, not consent", async () => {
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: minorBody({ guardianAware: true }), ip: "1.2.3.4" })).toEqual({ ok: true });
    expect(payload()).toMatchObject({ guardianName: null, awarenessWording: HULC_MINOR_GUARDIAN_AWARE_WORDING, consent: null });
  });

  it("the route answers exactly 201 { ok: true }, no ids", async () => {
    const request = new Request("https://hub.test/api/hulc/connect", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" },
      body: JSON.stringify(adultBody()),
    });
    const res = await POST(request);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("the route refuses an oversized body", async () => {
    const request = new Request("https://hub.test/api/hulc/connect", {
      method: "POST",
      body: JSON.stringify(adultBody({ prayerNeed: "x".repeat(20_000) })),
    });
    const res = await POST(request);
    expect(res.status).toBe(400);
    expect(store.capturePerson).not.toHaveBeenCalled();
  });
});
