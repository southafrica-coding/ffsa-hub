import { describe, expect, it, vi } from "vitest";
import type { HulcNightDetail } from "@/lib/hulc/contract";
import { cleanGapLines, createHulcApi, isAccessLost, withAccessLost } from "./api";

const NIGHT_ID = "11111111-1111-4111-8111-111111111111";
const PERSON_ID = "22222222-2222-4222-8222-222222222222";

function json(status: number, body: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** A mocked fetch that answers with `reply` and records each call. */
function mockFetch(reply: Response | Error | (() => Response)) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init: init ?? {} });
    if (reply instanceof Error) throw reply;
    return typeof reply === "function" ? reply() : reply;
  });
  return { fetch, calls };
}

const night: HulcNightDetail = {
  id: NIGHT_ID,
  campusId: "c",
  campusName: "Campus One",
  nightTypeName: "Jesus Night",
  title: null,
  location: null,
  startsAt: "2026-12-04T17:30:00.000Z",
  status: "open",
  counts: { in_room: 40, gave_life: 3, recommitted: 2, healed: 1, need_prayer: 4 },
  added: { total: 5, connectCard: 4, hostAdded: 1, afterTheNight: 0 },
  gaps: [{ kind: "gave_life", counted: 3, added: 2, explained: 0, missing: 1 }],
  canClose: false,
};

describe("requests", () => {
  it("sends same-origin JSON with cookies, never cached", async () => {
    const { fetch, calls } = mockFetch(json(200, { counts: night.counts }));
    const api = createHulcApi({ fetch });
    await api.bumpCount(NIGHT_ID, { kind: "in_room", delta: 1 });
    expect(calls[0]!.url).toBe(`/api/departments/hulk/hulc/nights/${NIGHT_ID}/counts`);
    expect(calls[0]!.init).toMatchObject({ method: "POST", credentials: "include", cache: "no-store" });
    expect((calls[0]!.init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ kind: "in_room", delta: 1 });
  });

  it("hits exactly the contract's paths", async () => {
    const { fetch, calls } = mockFetch(() => json(500, {}));
    const api = createHulcApi({ fetch });
    await api.connect({ token: "t".repeat(40), turnstileToken: "ts-token", isAdult: false, firstName: "A", school: "B" });
    await api.listNights({ status: "open", campusId: "c-1" });
    await api.createNight({ campusId: "c", nightTypeId: "t" });
    await api.getNight(NIGHT_ID);
    await api.listGuests(NIGHT_ID);
    await api.addGuest(NIGHT_ID, { idempotencyKey: "k".repeat(20), firstName: "A" });
    await api.bumpCount(NIGHT_ID, { kind: "healed", delta: 1 });
    await api.explainGap(NIGHT_ID, { kind: "healed", reason: "declined_number" });
    await api.closeNight(NIGHT_ID);
    await api.getInbox();
    await api.getInbox("c-1");
    await api.assign(PERSON_ID, { ownerUserId: "me" });
    await api.getPerson(PERSON_ID);
    await api.setStage(PERSON_ID, { stage: "contacted" });
    await api.setNextStep(PERSON_ID, { nextStep: "Coffee" });
    await api.logContact(PERSON_ID, { channel: "call" });
    await api.reverseOptOut(PERSON_ID, { reason: "Asked to hear from us again" });
    await api.listGrants("c-1");
    await api.grantRole({ email: "a@example.com", firstName: "A", role: "core_team", scopeType: "campus", campusId: "c-1" });
    await api.revokeRole("r-1");
    const base = "/api/departments/hulk/hulc";
    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      "POST /api/hulc/connect",
      `GET ${base}/nights?status=open&campusId=c-1`,
      `POST ${base}/nights`,
      `GET ${base}/nights/${NIGHT_ID}`,
      `GET ${base}/nights/${NIGHT_ID}/guests`,
      `POST ${base}/nights/${NIGHT_ID}/guests`,
      `POST ${base}/nights/${NIGHT_ID}/counts`,
      `POST ${base}/nights/${NIGHT_ID}/gaps`,
      `POST ${base}/nights/${NIGHT_ID}/close`,
      `GET ${base}/inbox`,
      `GET ${base}/inbox?campusId=c-1`,
      `POST ${base}/people/${PERSON_ID}/assign`,
      `GET ${base}/people/${PERSON_ID}`,
      `POST ${base}/people/${PERSON_ID}/stage`,
      `POST ${base}/people/${PERSON_ID}/next-step`,
      `POST ${base}/people/${PERSON_ID}/contact-log`,
      `POST ${base}/people/${PERSON_ID}/reverse-opt-out`,
      `GET ${base}/roles?campusId=c-1`,
      `POST ${base}/roles`,
      `POST ${base}/roles/r-1/revoke`,
    ]);
    expect(calls[3]!.init.body).toBeUndefined();
    expect(calls[4]!.init.body).toBeUndefined();
  });

  it("counts: a live tap sends exactly {kind, delta}; a sealed batch adds its idempotencyKey; never a value", async () => {
    const { fetch, calls } = mockFetch(() => json(200, { counts: night.counts }));
    const api = createHulcApi({ fetch });
    expect(api).not.toHaveProperty("setCount");
    await api.bumpCount(NIGHT_ID, { kind: "in_room", delta: -1 });
    await api.bumpCount(NIGHT_ID, { kind: "in_room", delta: 7, idempotencyKey: "batch-key-00000001" });
    expect(calls.map((c) => JSON.parse(String(c.init.body)))).toEqual([
      { kind: "in_room", delta: -1 },
      { kind: "in_room", delta: 7, idempotencyKey: "batch-key-00000001" },
    ]);
  });

  it("agreement_required / agreement_outdated are read by code (local codes, not in contract.ts)", async () => {
    const { fetch } = mockFetch(() => json(403, { code: "agreement_required", error: "Server words" }));
    const api = createHulcApi({ fetch, onAccessLost: vi.fn() });
    const result = await api.getInbox();
    expect(result).toMatchObject({ ok: false, code: "agreement_required", status: 403, retryable: false });
  });

  it("403 agreement_required is NOT lost access", async () => {
    const onAccessLost = vi.fn();
    const { fetch } = mockFetch(() => json(403, { code: "agreement_required" }));
    await createHulcApi({ fetch, onAccessLost }).getInbox();
    expect(onAccessLost).not.toHaveBeenCalled();
  });

  it("escapes ids in the path", async () => {
    const { fetch, calls } = mockFetch(json(404, { code: "not_found" }));
    await createHulcApi({ fetch }).getNight("../inbox");
    expect(calls[0]!.url).toBe("/api/departments/hulk/hulc/nights/..%2Finbox");
  });
});

describe("success", () => {
  it("unwraps each endpoint's body", async () => {
    const api = (body: unknown, status = 200) => createHulcApi({ fetch: mockFetch(json(status, body)).fetch });
    expect(await api({ ok: true }, 201).connect({} as never)).toEqual({ ok: true, data: { ok: true } });
    expect(await api({ night }).getNight(NIGHT_ID)).toEqual({ ok: true, data: night });
    expect(await api({ nights: [night] }).listNights()).toEqual({ ok: true, data: [night] });
    const saved = { outcome: "saved", noContact: false };
    expect(await api({ guest: saved }, 201).addGuest(NIGHT_ID, {} as never)).toEqual({ ok: true, data: saved });
    const closed = { peopleAdded: 5, withOwner: 2, waitingForOwner: 3 };
    expect(await api({ night, closed }).closeNight(NIGHT_ID)).toEqual({ ok: true, data: { night, closed } });
    const person = { id: PERSON_ID, ownerUserId: "u", stage: "assigned" };
    expect(await api({ person }).assign(PERSON_ID, { ownerUserId: "me" })).toEqual({ ok: true, data: person });
    const guests = [{ personId: PERSON_ID, firstName: "Sipho", stage: "new", source: "host_added", capturedAt: "2026-12-04T18:00:00Z" }];
    expect(await api({ guests }).listGuests(NIGHT_ID)).toEqual({ ok: true, data: guests });
    const state = { id: PERSON_ID, stage: "contacted", sideState: null, ownerUserId: "u", nextStep: null, nextStepAt: null };
    expect(await api({ person: state }).setStage(PERSON_ID, { stage: "contacted" })).toEqual({ ok: true, data: state });
    expect(await api({ contactLogId: "log-1", person: state }, 201).logContact(PERSON_ID, { channel: "call" })).toEqual({
      ok: true,
      data: { contactLogId: "log-1", person: state },
    });
    const grant = { id: "r-1", userId: "u", role: "host", scopeType: "campus", regionId: null, campusId: "c", expiresAt: null };
    expect(await api({ grants: [grant] }).listGrants("c")).toEqual({ ok: true, data: [grant] });
    expect(await api({ grant }).revokeRole("r-1")).toEqual({ ok: true, data: grant });
  });

  it("invite: every 2xx is { status: 'invited' }, whatever the body says (no grant or invite object is read)", async () => {
    const api = (status: number, body: unknown) => createHulcApi({ fetch: mockFetch(json(status, body)).fetch });
    const invited = { ok: true, data: { status: "invited" } };
    expect(await api(200, { status: "invited" }).grantRole({} as never)).toEqual(invited);
    const leaky = { grant: { id: "r-1", userId: "u-9" }, invite: { createdAccount: true, emailSent: false } };
    const result = await api(201, leaky).grantRole({} as never);
    expect(result).toEqual(invited);
    expect(JSON.stringify(result)).not.toMatch(/createdAccount|emailSent|u-9/);
  });

  it("add guest: only outcome 'saved'; personId, owner or any extra field is dropped", async () => {
    const api = (guest: unknown) => createHulcApi({ fetch: mockFetch(json(201, { guest })).fetch });
    const result = await api({ outcome: "saved", noContact: true, personId: PERSON_ID, ownerName: "Example Owner" }).addGuest(
      NIGHT_ID,
      {} as never
    );
    expect(result).toEqual({ ok: true, data: { outcome: "saved", noContact: true } });
    expect(JSON.stringify(result)).not.toMatch(/Example Owner|personId/);
    for (const outcome of ["created", "already_connected", "already_saved", "matched"]) {
      expect(await api({ outcome, noContact: false }).addGuest(NIGHT_ID, {} as never), outcome).toMatchObject({
        ok: false,
        code: "server_error",
      });
    }
  });

  it("guests: personId and stage may be null; malformed rows are dropped", async () => {
    const api = (guests: unknown) => createHulcApi({ fetch: mockFetch(json(200, { guests })).fetch });
    const at = "2026-12-04T18:00:00Z";
    const result = await api([
      { personId: PERSON_ID, firstName: "Sipho", stage: "new", source: "host_added", capturedAt: at },
      { personId: null, firstName: "Thandi", stage: null, source: "connect_card", capturedAt: at },
      { firstName: "Nobody", source: "made_up", capturedAt: at },
      "junk",
    ]).listGuests(NIGHT_ID);
    expect(result).toEqual({
      ok: true,
      data: [
        { personId: PERSON_ID, firstName: "Sipho", stage: "new", source: "host_added", capturedAt: at },
        { personId: null, firstName: "Thandi", stage: null, source: "connect_card", capturedAt: at },
      ],
    });
  });

  it("inbox: reconnectRequests are kept when well-formed and default to []", async () => {
    const api = (body: unknown) => createHulcApi({ fetch: mockFetch(json(200, body)).fetch });
    const base = { campusId: "c", campusName: "Campus One", people: [], owners: [], viewer: { userId: "u", canAssignOthers: true } };
    const request = { id: "rr-1", personId: PERSON_ID, displayName: "Thandi K.", requestedAt: "2026-12-01T10:00:00Z" };
    const result = await api({ ...base, reconnectRequests: [request, { id: 3 }] }).getInbox();
    expect(result).toMatchObject({ ok: true, data: { reconnectRequests: [request] } });
    expect(await api(base).getInbox()).toMatchObject({ ok: true, data: { reconnectRequests: [] } });
  });

  it("a person body must look like HulcPersonDetail; a missing whatsappLink becomes null", async () => {
    const api = (body: unknown) => createHulcApi({ fetch: mockFetch(json(200, body)).fetch });
    const detail = { id: PERSON_ID, firstName: "Lerato", access: "full", stage: "new" };
    expect(await api({ person: detail }).getPerson(PERSON_ID)).toEqual({ ok: true, data: { ...detail, whatsappLink: null } });
    const link = "https://wa.me/27825550100?text=PLACEHOLDER";
    expect(await api({ person: { ...detail, whatsappLink: link } }).getPerson(PERSON_ID)).toEqual({
      ok: true,
      data: { ...detail, whatsappLink: link },
    });
    expect(await api({ person: { id: PERSON_ID } }).getPerson(PERSON_ID)).toMatchObject({ ok: false, code: "server_error" });
  });

  it("a 2xx body of the wrong shape is a retryable server_error", async () => {
    const api = createHulcApi({ fetch: mockFetch(json(200, { nope: true })).fetch });
    expect(await api.getNight(NIGHT_ID)).toMatchObject({ ok: false, code: "server_error", retryable: true });
    const broken = createHulcApi({ fetch: mockFetch(new Response("<html>", { status: 200 })).fetch });
    expect(await broken.getInbox()).toMatchObject({ ok: false, code: "server_error" });
  });
});

describe("failures", () => {
  it("no signal: offline, retryable", async () => {
    const api = createHulcApi({ fetch: mockFetch(new TypeError("Failed to fetch")).fetch, isOnline: () => false });
    expect(await api.connect({} as never)).toEqual({ ok: false, code: "offline", retryable: true });
  });

  it("a thrown fetch while 'online' is network, retryable", async () => {
    const api = createHulcApi({ fetch: mockFetch(new TypeError("Failed to fetch")).fetch, isOnline: () => true });
    expect(await api.getNight(NIGHT_ID)).toEqual({ ok: false, code: "network", retryable: true });
  });

  it("429 and 5xx are retryable; 4xx are not", async () => {
    const cases: [number, unknown, string, boolean][] = [
      [429, { code: "rate_limited", error: "x" }, "rate_limited", true],
      [500, { code: "server_error", error: "x" }, "server_error", true],
      [502, null, "server_error", true],
      [404, { code: "card_closed", error: "x" }, "card_closed", false],
      [409, { code: "owner_at_cap", error: "x" }, "owner_at_cap", false],
      [409, { code: "person_not_contactable", error: "x" }, "person_not_contactable", false],
      [409, { code: "opt_out_locked", error: "x" }, "opt_out_locked", false],
      [409, { code: "already_granted", error: "x" }, "already_granted", false],
      [409, { code: "consent_unavailable", error: "x" }, "consent_unavailable", false],
      [409, { code: "busy", error: "x" }, "busy", true],
      [403, { code: "forbidden", error: "x" }, "forbidden", false],
      [401, {}, "not_authenticated", false],
    ];
    for (const [status, body, code, retryable] of cases) {
      const api = createHulcApi({ fetch: mockFetch(json(status, body)).fetch });
      expect(await api.assign(PERSON_ID, { ownerUserId: "me" }), `${status}`).toMatchObject({ ok: false, code, retryable, status });
    }
  });

  it("an unknown code falls back to the status, and server text is dropped", async () => {
    const api = createHulcApi({ fetch: mockFetch(json(409, { code: "weird", error: "Postgres says no" })).fetch });
    const result = await api.closeNight(NIGHT_ID);
    expect(result).toEqual({ ok: false, code: "unknown", retryable: false, status: 409 });
    expect(JSON.stringify(result)).not.toContain("Postgres");
  });

  it("invalid_input keeps the field KEYS only", async () => {
    const body = { code: "invalid_input", error: "x", fieldErrors: { whatsapp: "Server sentence", guardianName: "y" } };
    const result = await createHulcApi({ fetch: mockFetch(json(400, body)).fetch }).connect({} as never);
    expect(result).toEqual({ ok: false, code: "invalid_input", retryable: false, status: 400, fieldKeys: ["whatsapp", "guardianName"] });
    expect(JSON.stringify(result)).not.toContain("Server sentence");
  });

  it("409 gap_unresolved carries the cleaned gap lines", async () => {
    const body = {
      code: "gap_unresolved",
      error: "x",
      gaps: [
        { kind: "gave_life", counted: 3, added: 1, explained: 0, missing: 2 },
        { kind: "in_room", counted: 3, added: 1, explained: 0, missing: 2 },
        { kind: "healed", counted: "3" },
      ],
    };
    const result = await createHulcApi({ fetch: mockFetch(json(409, body)).fetch }).closeNight(NIGHT_ID);
    expect(result).toMatchObject({
      ok: false,
      code: "gap_unresolved",
      retryable: false,
      gaps: [{ kind: "gave_life", counted: 3, added: 1, explained: 0, missing: 2 }],
    });
  });
});

describe("access lost (role loss)", () => {
  const lostCases: [number, unknown][] = [
    [401, { code: "not_authenticated", error: "x" }],
    [401, {}],
    [403, { code: "forbidden", error: "x" }],
    [403, { code: "not_authenticated", error: "x" }],
  ];

  it("401, and 403 forbidden / not_authenticated, call onAccessLost", async () => {
    for (const [status, body] of lostCases) {
      const onAccessLost = vi.fn();
      const api = createHulcApi({ fetch: mockFetch(json(status, body)).fetch, onAccessLost });
      await api.getInbox();
      expect(onAccessLost, `${status} ${JSON.stringify(body)}`).toHaveBeenCalledTimes(1);
    }
  });

  it("calls it once, however many calls fail (no loop)", async () => {
    const onAccessLost = vi.fn();
    const api = createHulcApi({ fetch: mockFetch(() => json(401, {})).fetch, onAccessLost });
    await api.getInbox();
    await api.listNights();
    await api.getPerson(PERSON_ID);
    expect(onAccessLost).toHaveBeenCalledTimes(1);
  });

  it("not for cannot_grant_self (403), other 4xx, 5xx, no signal, or the public card", async () => {
    const onAccessLost = vi.fn();
    const replies = [
      json(403, { code: "cannot_grant_self", error: "x" }),
      json(404, { code: "not_found", error: "x" }),
      json(409, { code: "opt_out_locked", error: "x" }),
      json(429, { code: "rate_limited", error: "x" }),
      json(500, { code: "server_error", error: "x" }),
    ];
    for (const reply of replies) {
      await createHulcApi({ fetch: mockFetch(reply).fetch, onAccessLost }).grantRole({} as never);
    }
    await createHulcApi({ fetch: mockFetch(new TypeError("x")).fetch, onAccessLost }).getInbox();
    await createHulcApi({ fetch: mockFetch(json(403, { code: "forbidden" })).fetch, onAccessLost }).connect({} as never);
    expect(onAccessLost).not.toHaveBeenCalled();
  });

  it("isAccessLost reads the status and code only", () => {
    expect(isAccessLost({ ok: false, status: 401, code: "unknown" })).toBe(true);
    expect(isAccessLost({ ok: false, status: 403, code: "forbidden" })).toBe(true);
    expect(isAccessLost({ ok: false, status: 403, code: "cannot_grant_self" })).toBe(false);
    expect(isAccessLost({ ok: false, code: "offline" })).toBe(false);
    expect(isAccessLost({ ok: true })).toBe(false);
  });

  it("withAccessLost wraps any API object (fakes too), passes results through, and fires once", async () => {
    const onLost = vi.fn();
    const forbidden = { ok: false as const, code: "forbidden" as const, retryable: false, status: 403 };
    const fake = {
      getInbox: vi.fn(async () => forbidden),
      grantRole: vi.fn(async () => ({ ok: false as const, code: "cannot_grant_self" as const, retryable: false, status: 403 })),
    };
    const api = withAccessLost(fake, onLost);
    expect(await api.grantRole()).toMatchObject({ code: "cannot_grant_self" });
    expect(onLost).not.toHaveBeenCalled();
    expect(await api.getInbox()).toBe(forbidden);
    await api.getInbox();
    expect(onLost).toHaveBeenCalledTimes(1);
  });
});

describe("cleanGapLines", () => {
  it("keeps only well-formed lines of the four gap kinds", () => {
    expect(cleanGapLines(null)).toEqual([]);
    expect(cleanGapLines([{ kind: "healed", counted: 1, added: 0, explained: 0, missing: -1 }])).toEqual([]);
    expect(cleanGapLines([{ kind: "healed", counted: 1, added: 0, explained: 0, missing: 1, extra: "x" }])).toEqual([
      { kind: "healed", counted: 1, added: 0, explained: 0, missing: 1 },
    ]);
  });
});
