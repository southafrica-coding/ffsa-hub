import { describe, expect, it, vi } from "vitest";
import type { HulcNightDetail } from "@/lib/hulc/contract";
import { cleanGapLines, createHulcApi, hulcCountBody, isAccessLost, withAccessLost } from "./api";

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
    for (const raw of calls.map((c) => String(c.init.body))) {
      expect(raw).not.toMatch(/"value"/);
      if (raw.includes("batch-key")) continue;
      expect(raw).not.toMatch(/idempotencyKey/);
    }
  });

  it("hulcCountBody: a live tap omits the key field entirely; null/undefined/empty never appear in the JSON", () => {
    expect(hulcCountBody("in_room", 1)).toEqual({ kind: "in_room", delta: 1 });
    expect(hulcCountBody("in_room", 1, undefined)).toEqual({ kind: "in_room", delta: 1 });
    expect(hulcCountBody("in_room", 1, null)).toEqual({ kind: "in_room", delta: 1 });
    expect(hulcCountBody("in_room", 1, "")).toEqual({ kind: "in_room", delta: 1 });
    for (const body of [hulcCountBody("in_room", 1), hulcCountBody("in_room", 1, null), hulcCountBody("healed", -1, undefined)]) {
      const json = JSON.stringify(body);
      expect(json).not.toMatch(/idempotencyKey/);
      expect(json).not.toMatch(/"value"/);
      expect(Object.prototype.hasOwnProperty.call(body, "idempotencyKey")).toBe(false);
    }
    const sealed = hulcCountBody("in_room", 3, "batch-key-00000001");
    expect(sealed).toEqual({ kind: "in_room", delta: 3, idempotencyKey: "batch-key-00000001" });
    expect(JSON.stringify(sealed)).toBe('{"kind":"in_room","delta":3,"idempotencyKey":"batch-key-00000001"}');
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
    const hostClosed = { capturesAdded: 7 };
    expect(await api({ night, closed: hostClosed }).closeNight(NIGHT_ID)).toEqual({ ok: true, data: { night, closed: hostClosed } });
    const person = { id: PERSON_ID, ownerUserId: "u", stage: "assigned" };
    expect(await api({ person }).assign(PERSON_ID, { ownerUserId: "me" })).toEqual({ ok: true, data: person });
    const guests = [{ captureId: "cap-1", firstName: "Sipho", source: "host_added", capturedAt: "2026-12-04T18:00:00Z" }];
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

  it("invite: 201 is created; 200 is already held; the grant/invite body is never read", async () => {
    const api = (status: number, body: unknown) => createHulcApi({ fetch: mockFetch(json(status, body)).fetch });
    expect(await api(200, { grant: { id: "r-1" }, invite: { status: "invited" } }).grantRole({} as never)).toEqual({
      ok: true,
      data: { created: false },
    });
    const leaky = { grant: { id: "r-1", userId: "u-9" }, invite: { createdAccount: true, emailSent: false } };
    const result = await api(201, leaky).grantRole({} as never);
    expect(result).toEqual({ ok: true, data: { created: true } });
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

  it("guests: keyed by captureId; firstName is kept as sent (including a real name on a connect_card row); personId / stage and bad rows are dropped", async () => {
    const api = (guests: unknown) => createHulcApi({ fetch: mockFetch(json(200, { guests })).fetch });
    const at = "2026-12-04T18:00:00Z";
    const result = await api([
      { captureId: "cap-1", firstName: "Sipho", source: "host_added", capturedAt: at, personId: PERSON_ID, stage: "new" },
      { captureId: "cap-2", firstName: "Card guest", source: "connect_card", capturedAt: at },
      { captureId: "cap-4", firstName: "Lerato", source: "connect_card", capturedAt: at },
      { firstName: "No capture id", source: "connect_card", capturedAt: at },
      { captureId: "cap-3", firstName: "Nobody", source: "made_up", capturedAt: at },
      "junk",
    ]).listGuests(NIGHT_ID);
    expect(result).toEqual({
      ok: true,
      data: [
        { captureId: "cap-1", firstName: "Sipho", source: "host_added", capturedAt: at },
        { captureId: "cap-2", firstName: "Card guest", source: "connect_card", capturedAt: at },
        { captureId: "cap-4", firstName: "Lerato", source: "connect_card", capturedAt: at },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/personId|stage/);
  });

  it("delta 3 reads: card header, campuses, night types, my people, connect link, held captures", async () => {
    const api = (body: unknown, status = 200) => createHulcApi({ fetch: mockFetch(json(status, body)).fetch });
    const card = { campusName: "Ridgeview Campus", nightName: "Jesus Night", nightDate: "2026-12-04T17:00:00Z" };
    expect(await api(card).connectInfo("t".repeat(32))).toEqual({ ok: true, data: card });
    expect(await api({ campusName: "Ridgeview Campus", nightName: null, nightDate: null }).connectInfo("t".repeat(32))).toEqual({
      ok: true,
      data: { campusName: "Ridgeview Campus", nightName: null, nightDate: null },
    });
    const campus = {
      id: "c-1",
      name: "Ridgeview Campus",
      regionId: "r-1",
      city: null,
      roles: ["captain", "made_up"],
      can: { inbox: true, createNight: true, assign: true, manageTeam: true },
    };
    expect(await api({ campuses: [campus, { id: "c-2" }] }).listCampuses()).toEqual({
      ok: true,
      data: [{ ...campus, roles: ["captain"] }],
    });
    const type = { id: "t-1", slug: "jesus_night", name: "Jesus Night", countsResponses: true };
    expect(await api({ nightTypes: [type] }).listNightTypes()).toEqual({ ok: true, data: [type] });
    const mine = {
      id: PERSON_ID,
      campusId: "c-1",
      displayName: "Lerato M.",
      stage: "assigned",
      sideState: null,
      source: "connect_card",
      summary: "Gave their life",
      isMinor: false,
      createdAt: "2026-12-01T10:00:00Z",
      ownerAssignedAt: "2026-12-02T10:00:00Z",
      nextStep: "Send a first message",
      nextStepAt: null,
    };
    expect(await api({ people: [mine] }).listMyPeople()).toEqual({ ok: true, data: [mine] });
    const link = {
      nightId: NIGHT_ID,
      campusId: "c-1",
      token: "A".repeat(32),
      path: `/connect/hulc/${"A".repeat(32)}`,
      url: `https://hub.example.test/connect/hulc/${"A".repeat(32)}`,
      createdAt: "2026-12-04T16:00:00Z",
    };
    expect(await api({ link: null }).getConnectLink(NIGHT_ID)).toEqual({ ok: true, data: null });
    expect(await api({ link }, 201).createConnectLink(NIGHT_ID)).toEqual({ ok: true, data: link });
    // A link whose url isn't http(s) is never drawn.
    expect(await api({ link: { ...link, url: "javascript:alert(1)" } }).getConnectLink(NIGHT_ID)).toMatchObject({ ok: false, code: "server_error" });
    const held = {
      captureId: "cap-9",
      source: "connect_card",
      capturedAt: "2026-12-04T18:00:00Z",
      firstName: "Ayanda",
      lastName: null,
      email: null,
      responses: ["gave_life"],
      prayerNeed: "Example prayer need",
      appliedAt: null,
    };
    expect(await api({ held: [held] }).listHeldCaptures(NIGHT_ID)).toEqual({ ok: true, data: [held] });
    expect(await api({ confirmed: true }).confirmReconnect("rr-1", { reason: "They asked" })).toEqual({ ok: true, data: true });
    expect(await api({ attached: true }).attachHeldCapture(NIGHT_ID, "cap-9", { reason: "Same person" })).toEqual({ ok: true, data: true });
    const person = { id: PERSON_ID, ownerUserId: null, stage: "new" };
    expect(await api({ person }).unassign(PERSON_ID)).toEqual({ ok: true, data: person });
  });

  it("delta 3 writes send the contract's bodies: POST link (no body, or {rotate:true}), unassign {}, reasons", async () => {
    const link = { nightId: NIGHT_ID, campusId: "c", token: "A".repeat(32), path: "/p", url: "https://x.test/p", createdAt: "" };
    const { fetch, calls } = mockFetch(json(201, { link }));
    const api = createHulcApi({ fetch });
    await api.createConnectLink(NIGHT_ID);
    await api.createConnectLink(NIGHT_ID, { rotate: true });
    expect(calls[0]!.init?.body).toBeUndefined();
    expect(JSON.parse(String(calls[1]!.init?.body))).toEqual({ rotate: true });
    expect(calls[0]!.url).toBe(`/api/departments/hulk/hulc/nights/${NIGHT_ID}/connect-link`);
    const info = mockFetch(json(200, { campusName: "Ridgeview Campus", nightName: null, nightDate: null }));
    await createHulcApi({ fetch: info.fetch }).connectInfo("Tok_en-1234567890abcdefghijklmnop");
    expect(info.calls[0]!.url).toBe("/api/hulc/connect?token=Tok_en-1234567890abcdefghijklmnop");
    expect(info.calls[0]!.init?.cache).toBe("no-store");
  });

  it("counts: a replayed key's answer is the night's CURRENT counts, and that is what is returned", async () => {
    const current = { in_room: 41, gave_life: 3, recommitted: 1, healed: 0, need_prayer: 2 };
    const { fetch, calls } = mockFetch(json(200, { counts: current }));
    const api = createHulcApi({ fetch });
    const result = await api.bumpCount(NIGHT_ID, { kind: "in_room", delta: 5, idempotencyKey: "k".repeat(20) });
    expect(result).toEqual({ ok: true, data: current });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ kind: "in_room", delta: 5, idempotencyKey: "k".repeat(20) });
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
    expect(isAccessLost({ ok: false, status: 403, code: "agreement_required" })).toBe(false);
    // Host add: 403 forbidden that names the WhatsApp field is a refusal of that number, not role loss.
    expect(isAccessLost({ ok: false, status: 403, code: "forbidden", fieldKeys: ["whatsapp"] })).toBe(false);
    // A captain-only action (held captures, rotate, confirm, attach, unassign) answering 403.
    expect(isAccessLost({ ok: false, status: 403, code: "forbidden", scoped: true })).toBe(false);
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

  it("onAccessLost: a host-add 403 with fieldErrors.whatsapp and a scoped 403 (held captures) never fire it", async () => {
    const onAccessLost = vi.fn();
    const numberRefused = json(403, { error: "server text", code: "forbidden", fieldErrors: { whatsapp: "server text" } });
    const api = createHulcApi({ fetch: mockFetch(numberRefused).fetch, onAccessLost });
    const result = await api.addGuest(NIGHT_ID, { firstName: "Sipho", whatsapp: "0825550100", consentConfirmed: true });
    expect(result).toMatchObject({ ok: false, code: "forbidden", status: 403, fieldKeys: ["whatsapp"] });
    expect(JSON.stringify(result)).not.toMatch(/server text/);
    const held = createHulcApi({ fetch: mockFetch(json(403, { code: "forbidden" })).fetch, onAccessLost });
    expect(await held.listHeldCaptures(NIGHT_ID)).toMatchObject({ ok: false, code: "forbidden", scoped: true });
    expect(onAccessLost).not.toHaveBeenCalled();
    // A plain 403 forbidden on a data route still means access is gone.
    const plain = createHulcApi({ fetch: mockFetch(json(403, { code: "forbidden" })).fetch, onAccessLost });
    await plain.addGuest(NIGHT_ID, { firstName: "Sipho" });
    expect(onAccessLost).toHaveBeenCalledTimes(1);
  });

  it("the public card header never fires onAccessLost (any status)", async () => {
    const onAccessLost = vi.fn();
    const api = createHulcApi({ fetch: mockFetch(json(403, { code: "forbidden" })).fetch, onAccessLost });
    await api.connectInfo("t".repeat(32));
    expect(onAccessLost).not.toHaveBeenCalled();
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

  it("a host's line has no `added`: it is kept, and no `added` is made up", () => {
    const [line] = cleanGapLines([{ kind: "gave_life", counted: 3, explained: 1, missing: 2 }]);
    expect(line).toEqual({ kind: "gave_life", counted: 3, explained: 1, missing: 2 });
    expect(line).not.toHaveProperty("added");
  });
});

describe("host vs captain shapes (close and gap lines)", () => {
  const api = (body: unknown) => createHulcApi({ fetch: mockFetch(json(200, body)).fetch });
  const hostGaps = [{ kind: "gave_life", counted: 3, explained: 0, missing: 1 }];

  it("host: close is { capturesAdded } only, with gap lines of counted / explained / missing", async () => {
    const hostNight = { ...night, gaps: hostGaps };
    const result = await api({ night: hostNight, closed: { capturesAdded: 9 } }).closeNight(NIGHT_ID);
    expect(result).toEqual({ ok: true, data: { night: hostNight, closed: { capturesAdded: 9 } } });
    if (!result.ok) throw new Error("expected ok");
    expect(result.data.closed).not.toHaveProperty("peopleAdded");
    expect(result.data.closed).not.toHaveProperty("withOwner");
    expect(result.data.closed).not.toHaveProperty("waitingForOwner");
    expect(result.data.night.gaps[0]).not.toHaveProperty("added");
    const detail = await api({ night: hostNight }).getNight(NIGHT_ID);
    expect(detail).toEqual({ ok: true, data: hostNight });
  });

  it("captain: withOwner, waitingForOwner and added come through", async () => {
    const closed = { peopleAdded: 9, withOwner: 4, waitingForOwner: 5 };
    expect(await api({ night, closed }).closeNight(NIGHT_ID)).toEqual({ ok: true, data: { night, closed } });
  });

  it("a close with neither peopleAdded nor capturesAdded is a bad body (server_error)", async () => {
    expect(await api({ night, closed: { withOwner: 1 } }).closeNight(NIGHT_ID)).toMatchObject({ ok: false, code: "server_error" });
  });

  it("a host close that only sends peopleAdded is not used as a host result (still parsed as captain-shaped)", async () => {
    const result = await api({ night, closed: { peopleAdded: 3 } }).closeNight(NIGHT_ID);
    expect(result).toEqual({ ok: true, data: { night, closed: { peopleAdded: 3 } } });
    if (!result.ok) throw new Error("expected ok");
    expect(result.data.closed).not.toHaveProperty("capturesAdded");
  });
});
