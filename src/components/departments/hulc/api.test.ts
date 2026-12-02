import { describe, expect, it, vi } from "vitest";
import type { HulcNightDetail } from "@/lib/hulc/contract";
import { cleanGapLines, createHulcApi } from "./api";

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
    await api.setCount(NIGHT_ID, { kind: "in_room", value: 41 });
    expect(calls[0]!.url).toBe(`/api/departments/hulk/hulc/nights/${NIGHT_ID}/counts`);
    expect(calls[0]!.init).toMatchObject({ method: "POST", credentials: "include", cache: "no-store" });
    expect((calls[0]!.init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ kind: "in_room", value: 41 });
  });

  it("hits exactly the contract's paths", async () => {
    const { fetch, calls } = mockFetch(() => json(500, {}));
    const api = createHulcApi({ fetch });
    await api.connect({ token: "t".repeat(40), idempotencyKey: "k".repeat(20), isAdult: false, firstName: "A", school: "B" });
    await api.listNights({ status: "open", campusId: "c-1" });
    await api.createNight({ campusId: "c", nightTypeId: "t" });
    await api.getNight(NIGHT_ID);
    await api.addGuest(NIGHT_ID, { idempotencyKey: "k".repeat(20), firstName: "A" });
    await api.explainGap(NIGHT_ID, { kind: "healed", reason: "declined_number" });
    await api.closeNight(NIGHT_ID);
    await api.getInbox();
    await api.getInbox("c-1");
    await api.assign(PERSON_ID, { ownerUserId: "me" });
    const base = "/api/departments/hulk/hulc";
    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      "POST /api/hulc/connect",
      `GET ${base}/nights?status=open&campusId=c-1`,
      `POST ${base}/nights`,
      `GET ${base}/nights/${NIGHT_ID}`,
      `POST ${base}/nights/${NIGHT_ID}/guests`,
      `POST ${base}/nights/${NIGHT_ID}/gaps`,
      `POST ${base}/nights/${NIGHT_ID}/close`,
      `GET ${base}/inbox`,
      `GET ${base}/inbox?campusId=c-1`,
      `POST ${base}/people/${PERSON_ID}/assign`,
    ]);
    expect(calls[3]!.init.body).toBeUndefined();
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
    const guest = { personId: PERSON_ID, outcome: "matched", noContact: false, ownerName: "Anri K." };
    expect(await api({ guest }, 201).addGuest(NIGHT_ID, {} as never)).toEqual({ ok: true, data: guest });
    const closed = { peopleAdded: 5, withOwner: 2, waitingForOwner: 3 };
    expect(await api({ night, closed }).closeNight(NIGHT_ID)).toEqual({ ok: true, data: { night, closed } });
    const person = { id: PERSON_ID, ownerUserId: "u", stage: "assigned" };
    expect(await api({ person }).assign(PERSON_ID, { ownerUserId: "me" })).toEqual({ ok: true, data: person });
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

describe("cleanGapLines", () => {
  it("keeps only well-formed lines of the four gap kinds", () => {
    expect(cleanGapLines(null)).toEqual([]);
    expect(cleanGapLines([{ kind: "healed", counted: 1, added: 0, explained: 0, missing: -1 }])).toEqual([]);
    expect(cleanGapLines([{ kind: "healed", counted: 1, added: 0, explained: 0, missing: 1, extra: "x" }])).toEqual([
      { kind: "healed", counted: 1, added: 0, explained: 0, missing: 1 },
    ]);
  });
});
