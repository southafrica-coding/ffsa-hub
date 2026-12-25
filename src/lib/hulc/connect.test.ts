import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mocks only: the admin client, the rate limiter, the CRM upsert and Data's
// store functions. No database.
const store = vi.hoisted(() => ({
  resolveConnectLink: vi.fn(),
  getCampus: vi.fn(),
  activeConsentText: vi.fn(),
  captureKeySeen: vi.fn(),
  linkPersonContact: vi.fn(),
  capturePerson: vi.fn(),
  readConnectCard: vi.fn(),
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

import { HULC_CONNECT_RESPONSE_FLOOR_MS, HULC_MINOR_GUARDIAN_AWARE_WORDING, honeypotTripped, padToFloor, parseConnectBody, submitHulcConnect } from "./connect";
import { GET, POST } from "@/app/api/hulc/connect/route";

const TOKEN = "tok_abcdefghijklmnopqrstuvwxyz012345";
const CAMPUS = "11111111-1111-4111-8111-111111111111";
const OTHER_CAMPUS = "22222222-2222-4222-8222-222222222222";
const REGION = "33333333-3333-4333-8333-333333333333";
const KEY = "44444444-4444-4444-8444-444444444444";

const adultBody = (extra: Record<string, unknown> = {}) => ({
  token: TOKEN,
  turnstileToken: "ts-token",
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
  turnstileToken: "ts-token",
  idempotencyKey: KEY,
  isAdult: false,
  firstName: "Sipho",
  school: "Parktown Boys",
  ...extra,
});

const minorWithGuardian = (extra: Record<string, unknown> = {}) =>
  minorBody({ guardianName: "Mrs Dlamini", guardianWhatsapp: "+27825550199", guardianAware: true, ...extra });

const ok = <T>(data: T) => ({ data, error: null });

const fetchMock = vi.fn();
const siteverify = (success: boolean, extra: Record<string, unknown> = {}) => ({ ok: true, status: 200, json: async () => ({ success, action: "hulc-connect", hostname: "hub.test", ...extra }) });

beforeEach(() => {
  vi.stubEnv("HULC_CONNECT_CARD_LIVE", "true");
  vi.stubEnv("HULC_TURNSTILE_SECRET_KEY", "ts-secret");
  vi.stubEnv("HULC_TURNSTILE_HOSTNAMES", "hub.test");
  fetchMock.mockResolvedValue(siteverify(true));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-role-key");
  limiter.hit.mockResolvedValue({ allowed: true, remaining: 5, resetAt: new Date(Date.now() + 60_000) });
  store.resolveConnectLink.mockResolvedValue(ok({ campus_id: CAMPUS, region_id: REGION, night_id: "night-1", accepting: true }));
  store.getCampus.mockResolvedValue(ok(null));
  store.activeConsentText.mockResolvedValue(ok({ id: "consent-1", body: "We may WhatsApp you about HULC." }));
  store.captureKeySeen.mockResolvedValue(ok(false));
  store.linkPersonContact.mockResolvedValue(ok(true));
  store.capturePerson.mockResolvedValue(ok({ person_id: "p1", outcome: "created" }));
  upsert.upsertContactWithDedup.mockResolvedValue(ok({ action: "created", contactId: "contact-1" }));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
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

  it("fails closed: flag on but no Turnstile secret, or no HULC_TURNSTILE_HOSTNAMES (no Host fallback), is card_closed, with no limiter, fetch or write", async () => {
    for (const [name, value] of [["HULC_TURNSTILE_SECRET_KEY", ""], ["HULC_TURNSTILE_SECRET_KEY", "   "], ["HULC_TURNSTILE_HOSTNAMES", ""], ["HULC_TURNSTILE_HOSTNAMES", " , "]]) {
      vi.stubEnv("HULC_TURNSTILE_SECRET_KEY", "ts-secret");
      vi.stubEnv("HULC_TURNSTILE_HOSTNAMES", "hub.test");
      vi.stubEnv(name, value);
      const result = await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" });
      expect(result).toMatchObject({ ok: false, status: 404, body: { code: "card_closed" } });
      const request = new Request("https://hub.test/api/hulc/connect", { method: "POST", body: JSON.stringify(adultBody()) });
      const text = vi.spyOn(request, "text");
      expect((await POST(request)).status).toBe(404);
      expect(text).not.toHaveBeenCalled();
    }
    expect(limiter.hit).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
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

  it("nit 3: a first name (or an under-18's school) made only of zero-width characters is refused; real text around them is kept clean", () => {
    for (const blank of ["\u200B", "\u200B\u200C\u200D\u2060\uFEFF", " \u200B "]) {
      expect(parseConnectBody(adultBody({ firstName: blank }))).toMatchObject({ ok: false, body: { fieldErrors: { firstName: expect.any(String) } } });
      expect(parseConnectBody(minorBody({ firstName: blank }))).toMatchObject({ ok: false, body: { fieldErrors: { firstName: expect.any(String) } } });
      expect(parseConnectBody(minorBody({ school: blank }))).toMatchObject({ ok: false, body: { fieldErrors: { school: expect.any(String) } } });
    }
    expect(parseConnectBody(adultBody({ firstName: "\u200BThandi\u200B" }))).toMatchObject({ ok: true, value: { data: { firstName: "Thandi" } } });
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

  it("zero-width characters don't count as a guardian name (they were passing the empty check)", () => {
    for (const name of ["\u200B", "\u200B\u200D\uFEFF", " \u2060 "]) {
      expect(parseConnectBody(minorBody({ guardianName: name, guardianWhatsapp: "+27825550199" }))).toMatchObject({ body: { fieldErrors: { guardianName: expect.any(String) } } });
      expect(parseConnectBody(minorBody({ guardianName: name }))).toMatchObject({ ok: true, value: { guardianWhatsapp: null } });
    }
    expect(parseConnectBody(minorBody({ guardianName: "Mrs\u200B Dlamini", guardianWhatsapp: "+27825550199" }))).toMatchObject({
      ok: true,
      value: { data: { guardianName: "Mrs Dlamini" } },
    });
  });

  it("the guardian-aware error copy fits an optional tick", () => {
    const res = parseConnectBody(minorBody({ guardianAware: "yes" })) as unknown as { body: { fieldErrors: { guardianAware: string } } };
    expect(res.body.fieldErrors.guardianAware).toBe("Please tick this box, or leave it unticked.");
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
  it("token first, then IP + link (200), Turnstile, then per link (200) and globally (1000); never the raw IP or token", async () => {
    const result = await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" });
    expect(result).toEqual({ ok: true });
    expect(store.resolveConnectLink.mock.invocationCallOrder[0]!).toBeLessThan(limiter.hit.mock.invocationCallOrder[0]!);
    const calls = limiter.hit.mock.calls.map((c) => [c[0], c[1].limit]);
    expect(calls[0]![0]).toMatch(/^hulc:connect:ip:[A-Za-z0-9_-]{43}:[A-Za-z0-9_-]{43}$/);
    expect(calls[0]![1]).toBe(200);
    expect(calls[1]![0]).toMatch(/^hulc:connect:link:[A-Za-z0-9_-]{43}$/);
    expect(calls[1]![1]).toBe(200);
    expect(calls[2]).toEqual(["hulc:connect:global", 1000]);
    expect(JSON.stringify(calls)).not.toContain("1.2.3.4");
    expect(JSON.stringify(calls)).not.toContain(TOKEN);
    // Turnstile sits between the IP bucket and the shared buckets.
    expect(limiter.hit.mock.invocationCallOrder[0]!).toBeLessThan(fetchMock.mock.invocationCallOrder[0]!);
    expect(fetchMock.mock.invocationCallOrder[0]!).toBeLessThan(limiter.hit.mock.invocationCallOrder[1]!);

    limiter.hit.mockResolvedValueOnce({ allowed: false, remaining: 0, resetAt: new Date(Date.now() + 90_000) });
    const limited = await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" });
    expect(limited).toMatchObject({ ok: false, status: 429, body: { code: "rate_limited" } });
    expect(Number((limited as { headers: Record<string, string> }).headers["Retry-After"])).toBeGreaterThan(0);
  });

  it("a full room on one IP: 200 cards through the backstop (S1; was 60), the 201st is refused", async () => {
    const counts = new Map<string, number>();
    limiter.hit.mockImplementation(async (key: string, opts: { limit: number }) => {
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return { allowed: n <= opts.limit, remaining: Math.max(0, opts.limit - n), resetAt: new Date(Date.now() + 60_000) };
    });
    for (let i = 0; i < 200; i++) {
      expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody({ idempotencyKey: crypto.randomUUID() }), ip: "10.0.0.1" })).toEqual({ ok: true });
    }
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody({ idempotencyKey: crypto.randomUUID() }), ip: "10.0.0.1" })).toMatchObject({ status: 429 });
  });

  const countingLimiter = () => {
    const counts = new Map<string, number>();
    limiter.hit.mockImplementation(async (key: string, opts: { limit: number }) => {
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return { allowed: n <= opts.limit, remaining: Math.max(0, opts.limit - n), resetAt: new Date(Date.now() + 60_000) };
    });
    return counts;
  };
  const submitFrom = (ip: string) =>
    submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody({ idempotencyKey: crypto.randomUUID() }), ip });

  it("C1 (probe D-oneIP): one IP hammering a valid link is stopped by its OWN bucket (200, S1) and the denied requests never touch the link or global buckets", async () => {
    const counts = countingLimiter();
    let denied = 0;
    for (let i = 0; i < 500; i++) {
      const res = await submitFrom("10.9.9.9");
      if (!("ok" in res) || !res.ok) denied++;
    }
    expect(denied).toBe(300);
    const linkKey = [...counts.keys()].find((k) => k.startsWith("hulc:connect:link:"))!;
    expect(counts.get(linkKey)).toBe(200); // only the 200 that passed the IP bucket
    expect(counts.get("hulc:connect:global")).toBe(200);
    // The IP cap now equals the link cap (Turnstile is the abuse control), so this link is full for everyone;
    // another IP is refused by the LINK bucket, not by its own.
    expect(await submitFrom("10.8.8.8")).toMatchObject({ status: 429 });
    // Denied requests never reached Cloudflare either.
    expect(fetchMock).toHaveBeenCalledTimes(201);
  });

  it("C1: a request denied by the link bucket does not count against the global bucket", async () => {
    const counts = countingLimiter();
    for (let i = 0; i < 200; i++) expect(await submitFrom(`10.1.${Math.floor(i / 50)}.${i % 50}`)).toEqual({ ok: true });
    expect(await submitFrom("10.2.0.1")).toMatchObject({ status: 429 });
    expect(counts.get("hulc:connect:global")).toBe(200);
  });

  it("C1: a flood of valid-token requests from many IPs is capped per link at 200 and the rest are 429", async () => {
    countingLimiter();
    let passed = 0;
    for (let i = 0; i < 260; i++) {
      const res = await submitFrom(`172.16.${Math.floor(i / 250)}.${i % 250}`);
      if ("ok" in res && res.ok) passed++;
    }
    expect(passed).toBe(200);
  });

  it("C2: IPv6 is keyed on its /64: rotating the low 64 bits shares one bucket; another /64 does not", async () => {
    const counts = countingLimiter();
    await submitFrom("2001:db8:1:2:aaaa:bbbb:cccc:1");
    await submitFrom("2001:db8:1:2::9");
    await submitFrom("2001:0db8:0001:0002:ffff:ffff:ffff:ffff");
    await submitFrom("2001:db8:1:3::1");
    const ipKeys = [...counts.entries()].filter(([k]) => k.startsWith("hulc:connect:ip:"));
    expect(ipKeys.map(([, n]) => n).sort()).toEqual([1, 3]);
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

describe("submitHulcConnect: Turnstile (C2)", () => {
  it("verifies the widget token against Cloudflare siteverify with the secret, the token and the IP, before any write", async () => {
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "203.0.113.9" })).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    expect(init.method).toBe("POST");
    const form = init.body as URLSearchParams;
    expect(form.get("secret")).toBe("ts-secret");
    expect(form.get("response")).toBe("ts-token");
    expect(form.get("remoteip")).toBe("203.0.113.9");
    expect(fetchMock.mock.invocationCallOrder[0]!).toBeLessThan(store.capturePerson.mock.invocationCallOrder[0]!);
    expect(fetchMock.mock.invocationCallOrder[0]!).toBeLessThan(store.activeConsentText.mock.invocationCallOrder[0]!);
  });

  it("a missing or empty turnstileToken is invalid input and never reaches Cloudflare or the database", async () => {
    for (const turnstileToken of [undefined, "", "   "]) {
      const result = await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody({ turnstileToken }), ip: "1.2.3.4" });
      expect(result).toMatchObject({ ok: false, status: 400, body: { code: "invalid_input", fieldErrors: { turnstileToken: expect.any(String) } } });
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(store.capturePerson).not.toHaveBeenCalled();
  });

  it("a token Cloudflare rejects is invalid input (turnstileToken) and writes nothing, not even the shared buckets", async () => {
    fetchMock.mockResolvedValueOnce(siteverify(false));
    const result = await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" });
    expect(result).toMatchObject({ ok: false, status: 400, body: { code: "invalid_input", fieldErrors: { turnstileToken: expect.any(String) } } });
    expect(store.capturePerson).not.toHaveBeenCalled();
    expect(upsert.upsertContactWithDedup).not.toHaveBeenCalled();
    expect(limiter.hit).toHaveBeenCalledTimes(1);
  });

  it("Cloudflare down, slow or answering garbage fails closed (500 server_error) with no write", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const answer of [() => Promise.reject(new Error("net")), () => Promise.resolve({ ok: false, status: 503, json: async () => ({}) }), () => Promise.resolve({ ok: true, status: 200, json: async () => { throw new Error("bad json"); } })]) {
      fetchMock.mockImplementationOnce(answer);
      expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" })).toMatchObject({ ok: false, status: 500, body: { code: "server_error" } });
    }
    expect(store.capturePerson).not.toHaveBeenCalled();
  });

  it("an under-18 card needs it too", async () => {
    const result = await submitHulcConnect({ adminClient: admin.createAdminClient, body: minorBody({ turnstileToken: undefined }), ip: "1.2.3.4" });
    expect(result).toMatchObject({ ok: false, status: 400, body: { fieldErrors: { turnstileToken: expect.any(String) } } });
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

  it("no lookup before the capture: the card never reads the number's owner (F1/F2); campus and night go to hulc_capture as given", async () => {
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" })).toEqual({ ok: true });
    expect(payload()).toMatchObject({ campusId: CAMPUS, nightId: "night-1" });
    expect(payload()).not.toHaveProperty("existingPersonId");
    expect(Object.keys(store)).not.toContain("personByWhatsapp");
  });

  it("a matched person (any scope) gets no CRM row and no link: the CRM row is only for a person this card created", async () => {
    store.capturePerson.mockResolvedValueOnce(ok({ person_id: "known", outcome: "matched", owner_user_id: "owner", capture_id: "c1", out_of_scope_match: false, reconnect_requested: false }));
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" })).toEqual({ ok: true });
    store.capturePerson.mockResolvedValueOnce(ok({ person_id: null, outcome: "matched", owner_user_id: null, capture_id: "c2", out_of_scope_match: true, reconnect_requested: false }));
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody({ idempotencyKey: crypto.randomUUID() }), ip: "1.2.3.5" })).toEqual({ ok: true });
    expect(upsert.upsertContactWithDedup).not.toHaveBeenCalled();
    expect(store.linkPersonContact).not.toHaveBeenCalled();
  });

  it("the CRM row is made AFTER a successful capture of a new person, then linked to it", async () => {
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" })).toEqual({ ok: true });
    expect(store.capturePerson.mock.invocationCallOrder[0]!).toBeLessThan(upsert.upsertContactWithDedup.mock.invocationCallOrder[0]!);
    expect(store.linkPersonContact).toHaveBeenCalledWith(expect.anything(), "p1", "contact-1");
    expect(payload().contactId).toBeNull();
  });

  it("a refused capture leaves no CRM row", async () => {
    store.capturePerson.mockResolvedValueOnce({ data: null, error: { code: "HU004", message: "night_closed" } });
    await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" });
    expect(upsert.upsertContactWithDedup).not.toHaveBeenCalled();
  });

  it("N2: an opted-out person resubmitting is only captured; the app never reopens them and answers the same ok", async () => {
    store.capturePerson.mockResolvedValueOnce(ok({ person_id: "known", outcome: "matched", owner_user_id: "owner", capture_id: "c1", out_of_scope_match: false, reconnect_requested: true }));
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" })).toEqual({ ok: true });
    expect(store.capturePerson).toHaveBeenCalledTimes(1);
    expect(Object.keys(store).filter((k) => /reopen|reverse/i.test(k))).toEqual([]);
    expect(upsert.upsertContactWithDedup).not.toHaveBeenCalled();
  });

  it("idempotencyKey is optional: the server makes one, so Data can require it; a client key is still dedupe-checked", async () => {
    const { idempotencyKey: _drop, ...noKey } = adultBody();
    void _drop;
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: noKey, ip: "1.2.3.4" })).toEqual({ ok: true });
    expect(payload().idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(store.captureKeySeen).not.toHaveBeenCalled();
    vi.clearAllMocks();
    store.captureKeySeen.mockResolvedValue(ok(false));
    await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" });
    expect(store.captureKeySeen).toHaveBeenCalledWith(expect.anything(), KEY);
    expect(payload().idempotencyKey).toBe(KEY);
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
      contactId: null,
      whatsappE164: "+27825550101",
      email: "lerato@example.com",
      responses: ["gave_life", "need_prayer"],
      prayerNeed: "For my family",
      consent: { textId: "consent-1", wording: "We may WhatsApp you about HULC." },
      nightId: "night-1",
      actorUserId: null,
    });
  });

  it("keeps prayer text only when 'Need prayer' was ticked", async () => {
    await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody({ responses: ["healed"] }), ip: "1.2.3.4" });
    expect(payload().prayerNeed).toBeNull();
  });

  it("a CRM failure after the capture still answers ok and links nothing", async () => {
    upsert.upsertContactWithDedup.mockResolvedValueOnce({ data: null, error: { code: "23503" } });
    expect(await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody(), ip: "1.2.3.4" })).toEqual({ ok: true });
    expect(store.linkPersonContact).not.toHaveBeenCalled();
  });

  it("an under-18 is not written to the CRM; the guardian stays on the HULC record", async () => {
    const result = await submitHulcConnect({
      adminClient: admin.createAdminClient,
      body: minorWithGuardian({ responses: ["gave_life"], prayerNeed: "x" }),
      ip: "1.2.3.4",
    });
    expect(result).toEqual({ ok: true });
    expect(upsert.upsertContactWithDedup).not.toHaveBeenCalled();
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
    expect(HULC_MINOR_GUARDIAN_AWARE_WORDING).toBe(
      "My parent or legal guardian knows I am sharing their name and number with Fire & Fragrance South Africa (HULC) so a leader can contact them about follow-up."
    );
    expect(HULC_MINOR_GUARDIAN_AWARE_WORDING).not.toMatch(/PLACEHOLDER|PROVISIONAL/);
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

  it("the aware tick without a contact still snapshots the signed-off wording, not consent", async () => {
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

describe("GET /api/hulc/connect?token= (card header, delta 3 item 2)", () => {
  const card = { campus_name: "Wits", night_name: "Jesus Night", night_date: "2026-12-05T17:00:00Z", accepting: true };
  const getCard = (token: string | null = TOKEN, ip = "203.0.113.9") =>
    GET(new Request(`https://hub.test/api/hulc/connect${token === null ? "" : `?token=${token}`}`, { headers: { "x-forwarded-for": ip } }));
  beforeEach(() => {
    store.readConnectCard.mockResolvedValue(ok(card));
  });

  it("returns the campus name and the night's name and date, and nothing else", async () => {
    const res = await getCard();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ campusName: "Wits", nightName: "Jesus Night", nightDate: "2026-12-05T17:00:00Z" });
    expect(res.headers.get("cache-control")).toBe("no-store");
    // Names only: the lookup was made with the token alone, no write, no capture.
    expect(store.capturePerson).not.toHaveBeenCalled();
  });

  it("a campus card has no night", async () => {
    store.readConnectCard.mockResolvedValue(ok({ ...card, night_name: null, night_date: null }));
    expect(await (await getCard()).json()).toEqual({ campusName: "Wits", nightName: null, nightDate: null });
  });

  it("card_closed (404, the submit's rules): flag off, no Turnstile secret, unknown / revoked / closed, no consent text, bad token", async () => {
    vi.stubEnv("HULC_CONNECT_CARD_LIVE", "false");
    expect((await getCard()).status).toBe(404);
    vi.stubEnv("HULC_CONNECT_CARD_LIVE", "true");
    vi.stubEnv("HULC_TURNSTILE_SECRET_KEY", "");
    expect(await (await getCard()).json()).toMatchObject({ code: "card_closed" });
    vi.stubEnv("HULC_TURNSTILE_SECRET_KEY", "ts-secret");
    expect(store.readConnectCard).not.toHaveBeenCalled();

    store.readConnectCard.mockResolvedValue(ok(null));
    expect(await (await getCard()).json()).toMatchObject({ code: "card_closed" });
    store.readConnectCard.mockResolvedValue(ok({ ...card, accepting: false }));
    expect((await getCard()).status).toBe(404);
    store.readConnectCard.mockResolvedValue(ok(card));
    store.activeConsentText.mockResolvedValue(ok(null));
    expect((await getCard()).status).toBe(404);
    store.activeConsentText.mockResolvedValue(ok({ id: "consent-1", body: "x" }));
    for (const bad of [null, "short", "has spaces in it which is not allowed at all!!"]) {
      expect((await getCard(bad === null ? null : encodeURIComponent(bad))).status).toBe(404);
    }
  });

  it("M3: a valid token is limited per IP + token at 600 / 10 min; an unknown token only spends the bad-token bucket (no cardread key)", async () => {
    limiter.hit.mockResolvedValue({ allowed: false, remaining: 0, resetAt: new Date(Date.now() + 30_000) });
    const res = await getCard();
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
    const read = limiter.hit.mock.calls.find((c) => (c[0] as string).startsWith("hulc:connect:cardread:"))!;
    expect(read[0]).toMatch(/^hulc:connect:cardread:[A-Za-z0-9_-]{43}:[A-Za-z0-9_-]{43}$/);
    expect(read[1].limit).toBe(600);

    limiter.hit.mockReset();
    limiter.hit.mockResolvedValue({ allowed: true, remaining: 5, resetAt: new Date(Date.now() + 60_000) });
    store.readConnectCard.mockResolvedValue(ok(null));
    await getCard();
    const keys = limiter.hit.mock.calls.map((c) => c[0] as string);
    expect(keys.some((k) => k.startsWith("hulc:connect:cardread:"))).toBe(false);
    expect(keys.some((k) => k.startsWith("hulc:connect:badtoken:"))).toBe(true);
    // Keys are hashes: no raw token or IP in them.
    expect(keys.join()).not.toContain(TOKEN);
    expect(keys.join()).not.toContain("203.0.113.9");
  });
});

describe("C2 nit: an idempotency replay with a spent token is the original 201 no-op", () => {
  const KEY = "5b0c4a8e-7a43-4a55-8a27-0d1a64a3a111";

  it("a saved key answers 201 BEFORE Turnstile (no Cloudflare call, no shared buckets, no write)", async () => {
    store.captureKeySeen.mockResolvedValueOnce(ok(true));
    fetchMock.mockResolvedValue(siteverify(false)); // the spent token would now be refused
    const result = await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody({ idempotencyKey: KEY }), ip: "1.2.3.4" });
    expect(result).toEqual({ ok: true });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(store.capturePerson).not.toHaveBeenCalled();
    expect(limiter.hit).toHaveBeenCalledTimes(1); // only the IP bucket
  });

  it("an UNSEEN key still needs a valid Turnstile token; a junk token with an unseen key is refused", async () => {
    fetchMock.mockResolvedValue(siteverify(false));
    const result = await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody({ idempotencyKey: KEY }), ip: "1.2.3.4" });
    expect(result).toMatchObject({ ok: false, status: 400, body: { fieldErrors: { turnstileToken: expect.any(String) } } });
    expect(store.capturePerson).not.toHaveBeenCalled();
  });

  it("the replay check is after the token and IP checks: an unknown token never reads captures", async () => {
    store.resolveConnectLink.mockResolvedValueOnce(ok(null));
    await submitHulcConnect({ adminClient: admin.createAdminClient, body: adultBody({ idempotencyKey: KEY }), ip: "1.2.3.4" });
    expect(store.captureKeySeen).not.toHaveBeenCalled();
  });
});

describe("S2: every public answer takes at least the floor", () => {
  afterEach(() => vi.useRealTimers());

  it("padToFloor waits only for what is left of the floor", async () => {
    vi.useFakeTimers();
    let done = false;
    const wait = padToFloor(Date.now()).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(HULC_CONNECT_RESPONSE_FLOOR_MS - 1);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await wait;
    expect(done).toBe(true);
    // already slower than the floor: no wait at all
    const slow = Date.now() - HULC_CONNECT_RESPONSE_FLOOR_MS - 50;
    await padToFloor(slow);
  });

  it("the route holds success, refusal and honeypot answers to the floor (a constant, 1000 ms) and returns identical bodies for new vs known", async () => {
    vi.useFakeTimers();
    const call = async (outcome: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
      store.capturePerson.mockResolvedValue(ok(outcome));
      const request = new Request("https://hub.test/api/hulc/connect", { method: "POST", body: JSON.stringify(adultBody(extra)) });
      let settled = false;
      const pending = POST(request).then((res) => {
        settled = true;
        return res;
      });
      await vi.advanceTimersByTimeAsync(HULC_CONNECT_RESPONSE_FLOOR_MS - 1);
      const early = settled;
      await vi.advanceTimersByTimeAsync(1);
      const res = await pending;
      return { early, status: res.status, body: await res.json() };
    };
    const created = await call({ person_id: "p1", outcome: "created" });
    const matched = await call({ person_id: "p1", outcome: "matched" });
    const optedOut = await call({ person_id: null, outcome: "matched", reconnect_requested: true, out_of_scope_match: true });
    const honeypot = await call({ person_id: "p1", outcome: "created" }, { website: "spam" });
    for (const r of [created, matched, optedOut, honeypot]) {
      expect(r.early).toBe(false);
      expect(r).toMatchObject({ status: 201, body: { ok: true } });
      expect(Object.keys(r.body)).toEqual(["ok"]);
    }
    expect(JSON.stringify(created)).toBe(JSON.stringify(optedOut));
    expect(JSON.stringify(created)).toBe(JSON.stringify(matched));
  });

  it("an uncaught exception is padded to the floor too (try/finally), then rejects", async () => {
    vi.useFakeTimers();
    expect(HULC_CONNECT_RESPONSE_FLOOR_MS).toBe(1000);
    store.capturePerson.mockImplementation(() => {
      throw new Error("rpc exploded");
    });
    const request = new Request("https://hub.test/api/hulc/connect", { method: "POST", body: JSON.stringify(adultBody()) });
    let settled = false;
    const pending = POST(request).then(
      (res) => {
        settled = true;
        return res;
      },
      (error: unknown) => {
        settled = true;
        throw error;
      }
    );
    const outcome = pending.then(
      () => "resolved",
      () => "rejected"
    );
    await vi.advanceTimersByTimeAsync(HULC_CONNECT_RESPONSE_FLOOR_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toBeDefined();
    expect(settled).toBe(true);
  });
});

describe("M3: header reads per IP + token", () => {
  const other = "O".repeat(40);
  it("600 reads from one IP of one token pass, the 601st is refused; another token and another IP have their own buckets", async () => {
    vi.stubEnv("HULC_CONNECT_CARD_LIVE", "true");
    vi.stubEnv("HULC_TURNSTILE_SECRET_KEY", "ts-secret");
    store.readConnectCard.mockResolvedValue(ok({ campus_name: "Wits", night_name: null, night_date: null, accepting: true }));
    store.activeConsentText.mockResolvedValue(ok({ id: "c", body: "x" }));
    const counts = new Map<string, number>();
    limiter.hit.mockImplementation(async (key: string, opts: { limit: number }) => {
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return { allowed: n <= opts.limit, remaining: 0, resetAt: new Date(Date.now() + 60_000) };
    });
    const read = (token: string, ip: string) => GET(new Request(`https://hub.test/api/hulc/connect?token=${token}`, { headers: { "x-forwarded-for": ip } }));
    let ok200 = 0;
    for (let i = 0; i < 601; i++) if ((await read(TOKEN, "198.51.100.7")).status === 200) ok200++;
    expect(ok200).toBe(600);
    expect((await read(TOKEN, "198.51.100.7")).status).toBe(429);
    expect((await read(other, "198.51.100.7")).status).toBe(200);
    expect((await read(TOKEN, "198.51.100.8")).status).toBe(200);
  });
});
