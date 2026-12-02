import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HulcAddGuestBody, HulcConnectAdultBody as HulcConnectBody, HulcCounts } from "@/lib/hulc/contract";
import type { ApiResult } from "./api";
import {
  counterItemId,
  createIdbOutboxStore,
  createMemoryOutboxStore,
  createOutbox,
  isIdempotencyKey,
  newIdempotencyKey,
  sendWithApi,
  tapCounter,
  type OutboxItem,
  type OutboxSend,
  type SendResult,
} from "./outbox";

function clock(start = 1_000) {
  let t = start;
  return {
    now: () => t,
    tick: (ms: number) => {
      t += ms;
    },
  };
}

/** A send whose replies are scripted per call; records the items it was called with. */
function scripted(...replies: Array<SendResult | Error>) {
  const calls: OutboxItem[] = [];
  const send: OutboxSend = async (item) => {
    calls.push(item);
    const reply = replies.length ? replies.shift()! : { ok: true as const };
    if (reply instanceof Error) throw reply;
    return reply;
  };
  return { send, calls };
}

const NIGHT = "11111111-1111-4111-8111-111111111111";
const NETWORK: SendResult = { ok: false, code: "network", retryable: true };
const RATE: SendResult = { ok: false, code: "rate_limited", retryable: false };
const SERVER: SendResult = { ok: false, code: "server_error", retryable: false };
const CLOSED: SendResult = { ok: false, code: "card_closed", retryable: false };
const FORBIDDEN: SendResult = { ok: false, code: "forbidden", retryable: false };
const BAD_INPUT: SendResult = { ok: false, code: "invalid_input", retryable: false };

function card(key: string, firstName = "Thandi"): HulcConnectBody {
  return {
    token: "t".repeat(40),
    idempotencyKey: key,
    isAdult: true,
    firstName,
    whatsapp: "+27825550100",
    responses: [],
    consent: true,
    website: "",
  };
}

function guest(key: string): HulcAddGuestBody {
  return { idempotencyKey: key, firstName: "Sipho", whatsapp: null, responses: [] };
}

const KEY_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const KEY_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const KEY_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

describe("idempotency keys", () => {
  it("makes a v4-shaped uuid that fits Backend's key shape", () => {
    const key = newIdempotencyKey();
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(isIdempotencyKey(key)).toBe(true);
  });

  it("crypto.randomUUID output qualifies", () => {
    expect(isIdempotencyKey(globalThis.crypto.randomUUID())).toBe(true);
  });

  it("falls back when crypto.randomUUID is missing", () => {
    const original = globalThis.crypto;
    vi.stubGlobal("crypto", { getRandomValues: original.getRandomValues.bind(original) });
    try {
      const a = newIdempotencyKey();
      expect(isIdempotencyKey(a)).toBe(true);
      expect(a).not.toBe(newIdempotencyKey());
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("falls back when crypto is missing entirely", () => {
    vi.stubGlobal("crypto", undefined);
    try {
      expect(isIdempotencyKey(newIdempotencyKey())).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("checks the 16–100 [A-Za-z0-9_-] shape", () => {
    expect(isIdempotencyKey("a".repeat(16))).toBe(true);
    expect(isIdempotencyKey("a".repeat(100))).toBe(true);
    expect(isIdempotencyKey("a".repeat(15))).toBe(false);
    expect(isIdempotencyKey("a".repeat(101))).toBe(false);
    expect(isIdempotencyKey("abc def ghi jkl mno")).toBe(false);
    expect(isIdempotencyKey(42)).toBe(false);
  });
});

describe("enqueue", () => {
  it("stores a connect card under its idempotency key, pending, with the clock's time", async () => {
    const c = clock(5_000);
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: scripted().send, now: c.now });
    const item = await outbox.enqueueConnect(card(KEY_A));
    expect(item).toMatchObject({ id: KEY_A, kind: "connect", status: "pending", attempts: 0, createdAt: 5_000, rev: 0 });
  });

  it("the same card key again is a no-op (one item per card)", async () => {
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: scripted().send });
    await outbox.enqueueConnect(card(KEY_A, "Thandi"));
    const again = await outbox.enqueueConnect(card(KEY_A, "Changed"));
    expect(again.payload).toMatchObject({ firstName: "Thandi" });
    expect(await outbox.pendingCount()).toBe(1);
  });

  it("a guest is one item keyed by its idempotency key", async () => {
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: scripted().send });
    await outbox.enqueueGuest(NIGHT, guest(KEY_B));
    await outbox.enqueueGuest(NIGHT, guest(KEY_B));
    const items = await outbox.list();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: KEY_B, kind: "add_guest", payload: { nightId: NIGHT } });
  });

  it("keeps a stored copy, so later edits to the body don't leak in", async () => {
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: scripted().send });
    const body = card(KEY_A);
    await outbox.enqueueConnect(body);
    body.firstName = "Mutated";
    expect((await outbox.list())[0]!.payload).toMatchObject({ firstName: "Thandi" });
  });

  it("orders items by creation even when the clock doesn't move", async () => {
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: scripted().send, now: () => 7 });
    await outbox.enqueueConnect(card(KEY_C));
    await outbox.enqueueConnect(card(KEY_A));
    await outbox.enqueueConnect(card(KEY_B));
    expect((await outbox.list()).map((i) => i.id)).toEqual([KEY_C, KEY_A, KEY_B]);
  });
});

describe("counter coalescing", () => {
  it("keeps one item per (night, kind) holding the LATEST absolute value", async () => {
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: scripted().send });
    await outbox.enqueueCounter(NIGHT, "in_room", 1);
    await outbox.enqueueCounter(NIGHT, "in_room", 2);
    await outbox.enqueueCounter(NIGHT, "in_room", 3);
    await outbox.enqueueCounter(NIGHT, "gave_life", 1);
    const items = await outbox.list();
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ id: counterItemId(NIGHT, "in_room"), payload: { kind: "in_room", value: 3 }, rev: 2 });
    expect(items[1]).toMatchObject({ payload: { kind: "gave_life", value: 1 }, rev: 0 });
  });

  it("different nights don't coalesce", async () => {
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: scripted().send });
    await outbox.enqueueCounter(NIGHT, "healed", 1);
    await outbox.enqueueCounter("22222222-2222-4222-8222-222222222222", "healed", 4);
    expect(await outbox.pendingCount()).toBe(2);
  });

  it("sends only the latest value, never deltas", async () => {
    const { send, calls } = scripted();
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send });
    for (const value of [1, 2, 3, 2]) await outbox.enqueueCounter(NIGHT, "in_room", value);
    await outbox.flush();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.payload).toEqual({ nightId: NIGHT, kind: "in_room", value: 2 });
  });

  it("never stores a negative or fractional value", async () => {
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: scripted().send });
    await outbox.enqueueCounter(NIGHT, "in_room", -3);
    expect((await outbox.list())[0]!.payload).toMatchObject({ value: 0 });
  });

  it("a newer value queued while an older one is in flight is kept and sent next", async () => {
    let release!: () => void;
    const sent: number[] = [];
    let first = true;
    const send: OutboxSend = async (item) => {
      if (item.kind === "counter") sent.push(item.payload.value);
      if (first) {
        first = false;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return { ok: true };
    };
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send });
    await outbox.enqueueCounter(NIGHT, "in_room", 1);
    const flushing = outbox.flush();
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    await outbox.enqueueCounter(NIGHT, "in_room", 5);
    release();
    const result = await flushing;
    expect(sent).toEqual([1, 5]);
    expect(result.pending).toBe(0);
    expect(await outbox.pendingCount()).toBe(0);
  });

  it("replacing a failed counter puts it back in the queue", async () => {
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: scripted(FORBIDDEN).send });
    await outbox.enqueueCounter(NIGHT, "in_room", 1);
    await outbox.flush();
    expect(await outbox.pendingCount()).toBe(0);
    await outbox.enqueueCounter(NIGHT, "in_room", 2);
    expect((await outbox.list())[0]).toMatchObject({ status: "pending", attempts: 0, payload: { value: 2 } });
  });
});

describe("flush", () => {
  let c: ReturnType<typeof clock>;
  beforeEach(() => {
    c = clock();
  });

  async function seeded(send: OutboxSend, keys = [KEY_A, KEY_B, KEY_C], maxAttempts?: number) {
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send, now: c.now, maxAttempts });
    for (const key of keys) {
      await outbox.enqueueConnect(card(key));
      c.tick(1_000);
    }
    return outbox;
  }

  it("sends oldest first, one at a time, and removes each success", async () => {
    const { send, calls } = scripted();
    let inFlight = 0;
    let maxInFlight = 0;
    const counting: OutboxSend = async (item) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      inFlight--;
      return send(item);
    };
    const outbox = await seeded(counting);
    const result = await outbox.flush();
    expect(calls.map((i) => i.id)).toEqual([KEY_A, KEY_B, KEY_C]);
    expect(maxInFlight).toBe(1);
    expect(result).toEqual({ sent: 3, failed: 0, pending: 0, stopped: false });
  });

  it("keeps a network failure pending with attempts + 1 and stops", async () => {
    const { send, calls } = scripted(NETWORK);
    const outbox = await seeded(send);
    const result = await outbox.flush();
    expect(calls).toHaveLength(1);
    expect(result).toMatchObject({ sent: 0, pending: 3, stopped: true });
    expect((await outbox.list())[0]).toMatchObject({ attempts: 1, status: "pending", lastErrorCode: "network" });
  });

  it("treats rate_limited and server_error as retryable even if send says otherwise", async () => {
    for (const reply of [RATE, SERVER]) {
      const outbox = await seeded(scripted(reply).send, [KEY_A]);
      const result = await outbox.flush();
      expect(result.stopped).toBe(true);
      expect((await outbox.list())[0]!.status).toBe("pending");
    }
  });

  it("treats a thrown send as a network failure", async () => {
    const outbox = await seeded(scripted(new Error("boom")).send, [KEY_A]);
    await outbox.flush();
    expect((await outbox.list())[0]).toMatchObject({ status: "pending", lastErrorCode: "network" });
  });

  it("marks permanent failures failed with the code and carries on", async () => {
    const { send, calls } = scripted(CLOSED);
    const outbox = await seeded(send);
    const result = await outbox.flush();
    expect(calls).toHaveLength(3);
    expect(result).toEqual({ sent: 2, failed: 1, pending: 0, stopped: false });
    expect(await outbox.list()).toEqual([expect.objectContaining({ id: KEY_A, status: "failed", lastErrorCode: "card_closed" })]);
  });

  it("treats forbidden and invalid_input as permanent", async () => {
    for (const reply of [FORBIDDEN, BAD_INPUT]) {
      const outbox = await seeded(scripted(reply).send, [KEY_A]);
      const result = await outbox.flush();
      expect(result.failed).toBe(1);
    }
  });

  it("skips failed items on later flushes", async () => {
    const { send, calls } = scripted(CLOSED);
    const outbox = await seeded(send, [KEY_A]);
    await outbox.flush();
    await outbox.flush();
    expect(calls).toHaveLength(1);
  });

  it("retries on the next flush and succeeds", async () => {
    const { send, calls } = scripted(NETWORK);
    const outbox = await seeded(send, [KEY_A]);
    await outbox.flush();
    const result = await outbox.flush();
    expect(calls).toHaveLength(2);
    expect(result).toMatchObject({ sent: 1, pending: 0 });
  });

  it("sends the same idempotency key on every retry", async () => {
    const { send, calls } = scripted(NETWORK, NETWORK);
    const outbox = await seeded(send, [KEY_A]);
    await outbox.flush();
    await outbox.flush();
    await outbox.flush();
    expect(calls.map((i) => (i.kind === "connect" ? i.payload.idempotencyKey : null))).toEqual([KEY_A, KEY_A, KEY_A]);
  });

  it("gives up after maxAttempts retryable failures", async () => {
    const { send } = scripted(NETWORK, NETWORK, NETWORK);
    const outbox = await seeded(send, [KEY_A], 3);
    await outbox.flush();
    await outbox.flush();
    const result = await outbox.flush();
    expect(result).toMatchObject({ failed: 1, stopped: true });
    expect((await outbox.list())[0]).toMatchObject({ status: "failed", attempts: 3 });
  });

  it("shares one run when flush is called twice at once", async () => {
    const { send, calls } = scripted();
    const outbox = await seeded(send, [KEY_A]);
    const [a, b] = await Promise.all([outbox.flush(), outbox.flush()]);
    expect(a).toBe(b);
    expect(calls).toHaveLength(1);
  });

  it("an empty outbox flushes to nothing", async () => {
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: scripted().send });
    expect(await outbox.flush()).toEqual({ sent: 0, failed: 0, pending: 0, stopped: false });
  });
});

describe("retry and discard", () => {
  it("puts a failed item back in the queue with attempts reset", async () => {
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: scripted(CLOSED).send });
    await outbox.enqueueConnect(card(KEY_A));
    await outbox.flush();
    await outbox.retry(KEY_A);
    expect((await outbox.list())[0]).toMatchObject({ status: "pending", attempts: 0 });
    expect((await outbox.flush()).sent).toBe(1);
  });

  it("removes an item for good", async () => {
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: scripted().send });
    await outbox.enqueueConnect(card(KEY_A));
    await outbox.discard(KEY_A);
    expect(await outbox.list()).toEqual([]);
  });
});

describe("subscribe", () => {
  it("reports the pending count after enqueue, replace, send and failure", async () => {
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: scripted({ ok: true }, CLOSED).send });
    const seen: number[] = [];
    const stop = outbox.subscribe((n) => seen.push(n));
    await outbox.enqueueCounter(NIGHT, "in_room", 1);
    await outbox.enqueueCounter(NIGHT, "in_room", 2);
    await outbox.enqueueConnect(card(KEY_A));
    await outbox.flush();
    stop();
    await outbox.enqueueConnect(card(KEY_B));
    expect(seen).toEqual([1, 1, 2, 1, 0]);
  });
});

describe("sendWithApi", () => {
  const ok = async (): Promise<ApiResult<never>> => ({ ok: true, data: undefined as never });

  it("routes each kind to its endpoint with the stored body", async () => {
    const api = { connect: vi.fn(ok), addGuest: vi.fn(ok), setCount: vi.fn(ok) };
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: sendWithApi(api) });
    await outbox.enqueueConnect(card(KEY_A));
    await outbox.enqueueGuest(NIGHT, guest(KEY_B));
    await outbox.enqueueCounter(NIGHT, "need_prayer", 4);
    await outbox.flush();
    expect(api.connect).toHaveBeenCalledWith(card(KEY_A));
    expect(api.addGuest).toHaveBeenCalledWith(NIGHT, guest(KEY_B));
    expect(api.setCount).toHaveBeenCalledWith(NIGHT, { kind: "need_prayer", value: 4 });
  });

  it("passes failures through with their code and retryable flag", async () => {
    const fail = async (): Promise<ApiResult<never>> => ({ ok: false, code: "offline", retryable: true });
    const send = sendWithApi({ connect: fail, addGuest: fail, setCount: fail });
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send });
    await outbox.enqueueConnect(card(KEY_A));
    const result = await outbox.flush();
    expect(result.stopped).toBe(true);
    expect((await outbox.list())[0]).toMatchObject({ lastErrorCode: "offline" });
  });
});

describe("counters: live delta, replayed value", () => {
  const COUNTS: HulcCounts = { in_room: 41, gave_life: 3, recommitted: 2, healed: 1, need_prayer: 4 };
  const okCounts = async (): Promise<ApiResult<HulcCounts>> => ({ ok: true, data: COUNTS });
  const offline = async (): Promise<ApiResult<HulcCounts>> => ({ ok: false, code: "offline", retryable: true });

  function setup(bump: (nightId: string, body: { kind: string; delta: number }) => Promise<ApiResult<HulcCounts>>) {
    const unused = async (): Promise<ApiResult<never>> => ({ ok: true, data: undefined as never });
    const api = { connect: vi.fn(unused), addGuest: vi.fn(unused), setCount: vi.fn(okCounts), bumpCount: vi.fn(bump) };
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: sendWithApi(api) });
    return { api, outbox };
  }

  it("a live tap sends {kind, delta} and queues nothing", async () => {
    const { api, outbox } = setup(okCounts);
    const result = await tapCounter({ api, outbox, nightId: NIGHT, kind: "in_room", delta: 1, shownValue: () => 41 });
    expect(result).toEqual({ via: "live", ok: true, value: 41 });
    expect(api.bumpCount).toHaveBeenCalledWith(NIGHT, { kind: "in_room", delta: 1 });
    expect(api.setCount).not.toHaveBeenCalled();
    expect(await outbox.list()).toEqual([]);
  });

  it("a failed live delta becomes a VALUE item holding the number the screen shows", async () => {
    const { api, outbox } = setup(offline);
    const result = await tapCounter({ api, outbox, nightId: NIGHT, kind: "in_room", delta: 1, shownValue: () => 42 });
    expect(result).toEqual({ via: "outbox", value: 42 });
    const [item] = await outbox.list();
    expect(item).toMatchObject({ id: counterItemId(NIGHT, "in_room"), kind: "counter", payload: { nightId: NIGHT, kind: "in_room", value: 42 } });
    expect(item!.payload).not.toHaveProperty("delta");
  });

  it("the shown number is read when the delta fails, so a later tap's number wins", async () => {
    let shown = 42;
    const { api, outbox } = setup(async () => {
      shown = 44; // two more taps landed on screen while this one was in flight
      return { ok: false, code: "network", retryable: true };
    });
    await tapCounter({ api, outbox, nightId: NIGHT, kind: "in_room", delta: 1, shownValue: () => shown });
    expect((await outbox.list())[0]!.payload).toMatchObject({ value: 44 });
  });

  it("while a value is waiting, taps skip the live call and coalesce into that one value", async () => {
    const { api, outbox } = setup(offline);
    await tapCounter({ api, outbox, nightId: NIGHT, kind: "healed", delta: 1, shownValue: () => 2 });
    await tapCounter({ api, outbox, nightId: NIGHT, kind: "healed", delta: 1, shownValue: () => 3 });
    await tapCounter({ api, outbox, nightId: NIGHT, kind: "healed", delta: -1, shownValue: () => 2 });
    expect(api.bumpCount).toHaveBeenCalledTimes(1);
    const items = await outbox.list();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ payload: { kind: "healed", value: 2 }, rev: 2 });
  });

  it("replays send {kind, value}, never a delta, and only the latest value", async () => {
    const { api, outbox } = setup(offline);
    await tapCounter({ api, outbox, nightId: NIGHT, kind: "in_room", delta: 1, shownValue: () => 42 });
    await tapCounter({ api, outbox, nightId: NIGHT, kind: "in_room", delta: 1, shownValue: () => 43 });
    await outbox.flush();
    expect(api.setCount).toHaveBeenCalledTimes(1);
    expect(api.setCount).toHaveBeenCalledWith(NIGHT, { kind: "in_room", value: 43 });
    expect(api.bumpCount).toHaveBeenCalledTimes(1);
    expect(await outbox.list()).toEqual([]);
  });

  it("busy, 429 and 5xx also fall back to a value; a refusal for good queues nothing", async () => {
    for (const code of ["busy", "rate_limited", "server_error"] as const) {
      const { api, outbox } = setup(async () => ({ ok: false, code, retryable: true }));
      expect(await tapCounter({ api, outbox, nightId: NIGHT, kind: "gave_life", delta: 1, shownValue: () => 4 }), code).toEqual({
        via: "outbox",
        value: 4,
      });
    }
    const { api, outbox } = setup(async () => ({ ok: false, code: "night_closed", retryable: false, status: 409 }));
    expect(await tapCounter({ api, outbox, nightId: NIGHT, kind: "gave_life", delta: 1, shownValue: () => 4 })).toEqual({
      via: "live",
      ok: false,
      code: "night_closed",
    });
    expect(await outbox.list()).toEqual([]);
  });

  it("different counters and nights stay separate", async () => {
    const { api, outbox } = setup(offline);
    await tapCounter({ api, outbox, nightId: NIGHT, kind: "in_room", delta: 1, shownValue: () => 5 });
    await tapCounter({ api, outbox, nightId: NIGHT, kind: "healed", delta: 1, shownValue: () => 1 });
    await tapCounter({ api, outbox, nightId: "22222222-2222-4222-8222-222222222222", kind: "in_room", delta: 1, shownValue: () => 9 });
    expect((await outbox.list()).map((i) => i.payload)).toEqual([
      { nightId: NIGHT, kind: "in_room", value: 5 },
      { nightId: NIGHT, kind: "healed", value: 1 },
      { nightId: "22222222-2222-4222-8222-222222222222", kind: "in_room", value: 9 },
    ]);
  });
});

describe("stores", () => {
  it("memory store returns copies", async () => {
    const store = createMemoryOutboxStore();
    const outbox = createOutbox({ store, send: scripted().send });
    await outbox.enqueueConnect(card(KEY_A));
    const [first] = await store.getAll();
    (first!.payload as HulcConnectBody).firstName = "Changed";
    expect(((await store.getAll())[0]!.payload as HulcConnectBody).firstName).toBe("Thandi");
  });

  it("idb store falls back to memory without IndexedDB (SSR, old browsers)", async () => {
    const store = createIdbOutboxStore("test");
    const outbox = createOutbox({ store, send: scripted().send });
    await outbox.enqueueConnect(card(KEY_A));
    expect(await outbox.pendingCount()).toBe(1);
  });

  it("idb store falls back to memory when opening throws", async () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("indexedDB", {
      open: () => {
        throw new Error("denied");
      },
    });
    try {
      const outbox = createOutbox({ store: createIdbOutboxStore("test"), send: scripted().send });
      await outbox.enqueueConnect(card(KEY_A));
      expect(await outbox.pendingCount()).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
