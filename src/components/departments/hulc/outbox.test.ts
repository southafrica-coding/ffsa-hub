import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HulcCounts } from "@/lib/hulc/contract";
import { createHulcApi, type ApiResult } from "./api";
import {
  COUNT_DELTA_LIMIT,
  HULC_CARD_OUTBOX_DB,
  HULC_HOST_OUTBOX_DB,
  HULC_LEGACY_CONNECT_OUTBOX_DB,
  HULC_OUTBOX_DB_NAMES,
  OUTBOX_MAX_AGE_MS,
  clearAllOutboxes,
  flushAllOutboxes,
  counterItemId,
  createIdbOutboxStore,
  createMemoryOutboxStore,
  createOutbox,
  deleteLegacyConnectOutbox,
  failureVerdict,
  isIdempotencyKey,
  newIdempotencyKey,
  sendWithApi,
  splitDelta,
  tapCounter,
  type CounterPayload,
  type CreateOutboxOptions,
  type OutboxItem,
  type OutboxSend,
  type OutboxStore,
  type QueuedGuestBody,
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

/** Deterministic keys that fit Backend's key shape. */
function keys() {
  let n = 0;
  return () => `batch-key-${String(++n).padStart(8, "0")}`;
}

const USER = "user-aaaaaaaa";
const OTHER_USER = "user-bbbbbbbb";
const NIGHT = "11111111-1111-4111-8111-111111111111";
const NIGHT_2 = "22222222-2222-4222-8222-222222222222";
const NETWORK: SendResult = { ok: false, code: "network", retryable: true };
const OFFLINE: SendResult = { ok: false, code: "offline", retryable: true };
const RATE: SendResult = { ok: false, code: "rate_limited", retryable: true };
const SERVER: SendResult = { ok: false, code: "server_error", retryable: true };
const BUSY: SendResult = { ok: false, code: "busy", retryable: true };
const CLOSED: SendResult = { ok: false, code: "night_closed", retryable: false };
const NOT_FOUND: SendResult = { ok: false, code: "not_found", retryable: false };
const FORBIDDEN: SendResult = { ok: false, code: "forbidden", retryable: false };
const SIGNED_OUT: SendResult = { ok: false, code: "not_authenticated", retryable: false };
const AGREEMENT: SendResult = { ok: false, code: "agreement_required", retryable: false };
const AGREEMENT_OUTDATED: SendResult = { ok: false, code: "agreement_outdated", retryable: false };
const BAD_INPUT: SendResult = { ok: false, code: "invalid_input", retryable: false };

/** Fake names only. */
function guest(key: string, firstName = "Sipho"): QueuedGuestBody {
  return { idempotencyKey: key, firstName, lastName: "Exampleson", whatsapp: "+27825550100", responses: [], consentConfirmed: true };
}

const KEY_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const KEY_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const KEY_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function make(options: Partial<CreateOutboxOptions> & { send?: OutboxSend } = {}) {
  return createOutbox({
    store: options.store ?? createMemoryOutboxStore(),
    send: options.send ?? scripted().send,
    ownerUserId: options.ownerUserId ?? USER,
    now: options.now,
    newKey: options.newKey ?? keys(),
  });
}

function counterPayload(item: OutboxItem): CounterPayload {
  if (item.kind !== "counter") throw new Error("not a counter");
  return item.payload;
}

describe("idempotency keys", () => {
  it("makes a v4-shaped uuid that fits Backend's key shape", () => {
    const key = newIdempotencyKey();
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(isIdempotencyKey(key)).toBe(true);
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
    expect(isIdempotencyKey(keys()())).toBe(true);
  });
});

describe("what the outbox holds", () => {
  it("has no connect-card kind: only guests and counters, each with its owner", async () => {
    const outbox = make();
    expect(outbox).not.toHaveProperty("enqueueConnect");
    await outbox.enqueueGuest(NIGHT, guest(KEY_A));
    await outbox.enqueueCounter(NIGHT, "in_room", 3);
    const items = await outbox.list();
    expect(items.map((i) => i.kind)).toEqual(["add_guest", "counter"]);
    expect(items.map((i) => i.ownerUserId)).toEqual([USER, USER]);
  });

  it("a guest is only { nightId, body }; an open counter batch only { nightId, kind, delta } (no key, no value)", async () => {
    const outbox = make();
    await outbox.enqueueGuest(NIGHT, guest(KEY_A));
    await outbox.enqueueCounter(NIGHT, "healed", 2);
    const [g, c] = await outbox.list();
    expect(Object.keys(g!.payload).sort()).toEqual(["body", "nightId"]);
    expect(Object.keys(c!.payload).sort()).toEqual(["delta", "kind", "nightId"]);
  });
});

describe("enqueue", () => {
  it("stores a guest under its idempotency key, with the clock's time", async () => {
    const c = clock(5_000);
    const outbox = make({ now: c.now });
    const item = await outbox.enqueueGuest(NIGHT, guest(KEY_A));
    expect(item).toMatchObject({ id: KEY_A, kind: "add_guest", attempts: 0, createdAt: 5_000, rev: 0, ownerUserId: USER });
  });

  it("the same guest key again is a no-op (one item per guest)", async () => {
    const outbox = make();
    await outbox.enqueueGuest(NIGHT, guest(KEY_B, "Sipho"));
    const again = await outbox.enqueueGuest(NIGHT, guest(KEY_B, "Changed"));
    expect(again.payload).toMatchObject({ nightId: NIGHT, body: { firstName: "Sipho" } });
    expect(await outbox.pendingCount()).toBe(1);
  });

  it("keeps a stored copy, so later edits to the body don't leak in", async () => {
    const outbox = make();
    const body = guest(KEY_A);
    await outbox.enqueueGuest(NIGHT, body);
    body.firstName = "Mutated";
    expect((await outbox.list())[0]!.payload).toMatchObject({ body: { firstName: "Sipho" } });
  });

  it("orders items by creation even when the clock doesn't move", async () => {
    const outbox = make({ now: () => 7 });
    await outbox.enqueueGuest(NIGHT, guest(KEY_C));
    await outbox.enqueueGuest(NIGHT, guest(KEY_A));
    await outbox.enqueueGuest(NIGHT, guest(KEY_B));
    expect((await outbox.list()).map((i) => i.id)).toEqual([KEY_C, KEY_A, KEY_B]);
  });
});

describe("counter batches: summing", () => {
  it("sums taps into ONE open batch per (night, kind)", async () => {
    const outbox = make();
    for (const d of [1, 1, 1, -1, 1]) await outbox.enqueueCounter(NIGHT, "in_room", d);
    await outbox.enqueueCounter(NIGHT, "gave_life", 1);
    const items = await outbox.list();
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ id: counterItemId(NIGHT, "in_room"), payload: { kind: "in_room", delta: 3 }, rev: 4 });
    expect(items[0]!.payload).not.toHaveProperty("idempotencyKey");
    expect(items[1]).toMatchObject({ payload: { kind: "gave_life", delta: 1 }, rev: 0 });
  });

  it("different nights and kinds stay separate", async () => {
    const outbox = make();
    await outbox.enqueueCounter(NIGHT, "healed", 1);
    await outbox.enqueueCounter(NIGHT_2, "healed", 4);
    await outbox.enqueueCounter(NIGHT, "in_room", -2);
    expect((await outbox.list()).map((i) => counterPayload(i))).toEqual([
      { nightId: NIGHT, kind: "healed", delta: 1 },
      { nightId: NIGHT_2, kind: "healed", delta: 4 },
      { nightId: NIGHT, kind: "in_room", delta: -2 },
    ]);
  });

  it("a batch that sums to 0 is dropped (nothing is sent)", async () => {
    const { send, calls } = scripted();
    const outbox = make({ send });
    await outbox.enqueueCounter(NIGHT, "in_room", 1);
    await outbox.enqueueCounter(NIGHT, "in_room", 1);
    expect(await outbox.enqueueCounter(NIGHT, "in_room", -2)).toBeNull();
    expect(await outbox.pendingCount()).toBe(0);
    expect(await outbox.enqueueCounter(NIGHT, "healed", 0)).toBeNull();
    await outbox.flush();
    expect(calls).toEqual([]);
  });

  it("splitDelta keeps every chunk within ±1000, same sign", () => {
    expect(COUNT_DELTA_LIMIT).toBe(1000);
    expect(splitDelta(0)).toEqual([]);
    expect(splitDelta(7)).toEqual([7]);
    expect(splitDelta(1000)).toEqual([1000]);
    expect(splitDelta(2500)).toEqual([1000, 1000, 500]);
    expect(splitDelta(-1001)).toEqual([-1000, -1]);
  });
});

describe("counter batches: sealing and replay", () => {
  it("replays a sealed batch as {kind, delta, idempotencyKey}: one change for many taps", async () => {
    const { send, calls } = scripted();
    const outbox = make({ send });
    for (let i = 0; i < 5; i++) await outbox.enqueueCounter(NIGHT, "in_room", 1);
    await outbox.flush();
    expect(calls).toHaveLength(1);
    expect(counterPayload(calls[0]!)).toEqual({ nightId: NIGHT, kind: "in_room", delta: 5, idempotencyKey: "batch-key-00000001" });
    expect(calls[0]!.payload).not.toHaveProperty("value");
    expect(await outbox.list()).toEqual([]);
  });

  it("the key is made when the batch is SEALED (a replay starts), not when the taps are saved", async () => {
    const newKey = vi.fn(keys());
    const outbox = make({ send: scripted(NETWORK).send, newKey });
    await outbox.enqueueCounter(NIGHT, "in_room", 1);
    await outbox.enqueueCounter(NIGHT, "in_room", 1);
    expect(newKey).not.toHaveBeenCalled();
    await outbox.flush();
    expect(newKey).toHaveBeenCalledTimes(1);
    const [sealed] = await outbox.list();
    expect(sealed).toMatchObject({ payload: { delta: 2, idempotencyKey: "batch-key-00000001" }, attempts: 1, lastErrorCode: "network" });
  });

  it("every retry of a sealed batch reuses ITS key", async () => {
    const { send, calls } = scripted(NETWORK, OFFLINE, RATE);
    const outbox = make({ send });
    await outbox.enqueueCounter(NIGHT, "healed", 3);
    for (let i = 0; i < 4; i++) await outbox.flush();
    expect(calls.map((c) => counterPayload(c).idempotencyKey)).toEqual([
      "batch-key-00000001",
      "batch-key-00000001",
      "batch-key-00000001",
      "batch-key-00000001",
    ]);
    expect(await outbox.pendingCount()).toBe(0);
  });

  it("taps made while a sealed batch is in flight start a NEW batch with a new key: nothing lost, nothing twice", async () => {
    let release!: () => void;
    const sent: CounterPayload[] = [];
    let first = true;
    const send: OutboxSend = async (item) => {
      sent.push(counterPayload(item));
      if (first) {
        first = false;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      return { ok: true };
    };
    const outbox = make({ send });
    await outbox.enqueueCounter(NIGHT, "in_room", 1);
    await outbox.enqueueCounter(NIGHT, "in_room", 1);
    const flushing = outbox.flush();
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    // Two more taps while the first batch (+2) is on the wire.
    await outbox.enqueueCounter(NIGHT, "in_room", 1);
    await outbox.enqueueCounter(NIGHT, "in_room", 1);
    await outbox.enqueueCounter(NIGHT, "in_room", 1);
    release();
    const result = await flushing;
    expect(sent).toEqual([
      { nightId: NIGHT, kind: "in_room", delta: 2, idempotencyKey: "batch-key-00000001" },
      { nightId: NIGHT, kind: "in_room", delta: 3, idempotencyKey: "batch-key-00000002" },
    ]);
    expect(result).toMatchObject({ sent: 2, pending: 0 });
  });

  it("a new tap while a sealed batch WAITS for retry also goes in a new batch, and the old one keeps its key", async () => {
    const { send, calls } = scripted(NETWORK);
    const outbox = make({ send });
    await outbox.enqueueCounter(NIGHT, "in_room", 4);
    await outbox.flush(); // sealed with key 1, failed
    await outbox.enqueueCounter(NIGHT, "in_room", 1); // a new open batch
    expect((await outbox.list()).map((i) => counterPayload(i))).toEqual([
      { nightId: NIGHT, kind: "in_room", delta: 4, idempotencyKey: "batch-key-00000001" },
      { nightId: NIGHT, kind: "in_room", delta: 1 },
    ]);
    await outbox.flush();
    expect(calls.map((c) => [counterPayload(c).delta, counterPayload(c).idempotencyKey])).toEqual([
      [4, "batch-key-00000001"],
      [4, "batch-key-00000001"],
      [1, "batch-key-00000002"],
    ]);
  });

  it("a batch beyond ±1000 is sealed as several batches, each with its own key, in order", async () => {
    const { send, calls } = scripted();
    const outbox = make({ send });
    await outbox.enqueueCounter(NIGHT, "in_room", 2500);
    await outbox.enqueueCounter(NIGHT, "healed", -1200);
    await outbox.flush();
    expect(calls.map((c) => counterPayload(c))).toEqual([
      { nightId: NIGHT, kind: "in_room", delta: 1000, idempotencyKey: "batch-key-00000001" },
      { nightId: NIGHT, kind: "in_room", delta: 1000, idempotencyKey: "batch-key-00000002" },
      { nightId: NIGHT, kind: "in_room", delta: 500, idempotencyKey: "batch-key-00000003" },
      { nightId: NIGHT, kind: "healed", delta: -1000, idempotencyKey: "batch-key-00000004" },
      { nightId: NIGHT, kind: "healed", delta: -200, idempotencyKey: "batch-key-00000005" },
    ]);
  });
});

describe("owner", () => {
  it("only this user's items are listed, counted and replayed; another user's are deleted on load", async () => {
    const store = createMemoryOutboxStore();
    const first = make({ store, ownerUserId: OTHER_USER });
    await first.enqueueGuest(NIGHT, guest(KEY_A, "Thandi"));
    await first.enqueueCounter(NIGHT, "in_room", 2);

    const { send, calls } = scripted();
    const mine = make({ store, ownerUserId: USER, send });
    expect(await mine.list()).toEqual([]);
    expect(await mine.pendingCount()).toBe(0);
    await mine.flush();
    expect(calls).toEqual([]);
    expect(await store.getAll()).toEqual([]);
    expect(JSON.stringify(await store.getAll())).not.toContain("Thandi");
  });

  it("another user's items are purged as soon as the outbox opens, before any list or flush", async () => {
    const store = createMemoryOutboxStore();
    const first = make({ store, ownerUserId: OTHER_USER });
    await first.enqueueGuest(NIGHT, guest(KEY_A, "Thandi"));
    await first.enqueueGuest(NIGHT, guest(KEY_B, "Lerato"));
    const { send, calls } = scripted();
    make({ store, ownerUserId: USER, send });
    // Only the open: no list, count or flush has been asked for.
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(await store.getAll()).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("items saved before items had an owner are deleted too", async () => {
    const store = createMemoryOutboxStore();
    const legacy = { id: KEY_A, kind: "add_guest", payload: { nightId: NIGHT, body: guest(KEY_A) }, createdAt: 1, rev: 0, attempts: 0 };
    await store.put(legacy as unknown as OutboxItem);
    const outbox = make({ store });
    expect(await outbox.pendingCount()).toBe(0);
    expect(await store.getAll()).toEqual([]);
  });
});

describe("expiry", () => {
  it("items older than 24 hours are dropped inside the flush, never sent, and remembered by code only", async () => {
    const c = clock();
    const { send, calls } = scripted();
    const outbox = make({ send, now: c.now });
    await outbox.enqueueGuest(NIGHT, guest(KEY_A, "Sipho"));
    await outbox.enqueueCounter(NIGHT, "in_room", 3);
    c.tick(OUTBOX_MAX_AGE_MS + 10);
    await outbox.enqueueGuest(NIGHT, guest(KEY_B));
    const result = await outbox.flush();
    expect(calls.map((i) => i.id)).toEqual([KEY_B]);
    expect(result).toMatchObject({ sent: 1, failed: 2, pending: 0 });
    expect(outbox.dropped()).toEqual([
      { id: KEY_A, kind: "add_guest", nightId: NIGHT, code: "outbox_expired" },
      { id: counterItemId(NIGHT, "in_room"), kind: "counter", nightId: NIGHT, code: "outbox_expired", counterKind: "in_room", delta: 3 },
    ]);
    expect(JSON.stringify(outbox.dropped())).not.toMatch(/Sipho|Exampleson|\+27/);
  });

  it("an item exactly 24 hours old is still sent", async () => {
    const c = clock();
    const { send, calls } = scripted();
    const outbox = make({ send, now: c.now });
    await outbox.enqueueGuest(NIGHT, guest(KEY_A));
    c.tick(OUTBOX_MAX_AGE_MS);
    await outbox.flush();
    expect(calls).toHaveLength(1);
  });
});

describe("flush", () => {
  let c: ReturnType<typeof clock>;
  beforeEach(() => {
    c = clock();
  });

  async function seeded(send: OutboxSend, guestKeys = [KEY_A, KEY_B, KEY_C], store?: OutboxStore) {
    const outbox = make({ send, now: c.now, store });
    for (const key of guestKeys) {
      await outbox.enqueueGuest(NIGHT, guest(key));
      c.tick(1_000);
    }
    return outbox;
  }

  it("sends oldest first, one at a time, and DELETES each success", async () => {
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
    expect(await outbox.list()).toEqual([]);
  });

  it("a sent guest leaves nothing behind in the store (no copy of the name or number)", async () => {
    const store = createMemoryOutboxStore();
    const outbox = make({ store });
    await outbox.enqueueGuest(NIGHT, guest(KEY_A, "Sipho"));
    await outbox.flush();
    expect(await store.getAll()).toEqual([]);
    expect(JSON.stringify(outbox.dropped())).not.toContain("Sipho");
  });

  it("no signal (offline / network) and 429 are retried however many times", async () => {
    for (const reply of [NETWORK, OFFLINE, RATE]) {
      const replies = Array.from({ length: 11 }, () => reply);
      const outbox = await seeded(scripted(...replies).send, [KEY_A]);
      for (let i = 0; i < 11; i++) expect((await outbox.flush()).stopped).toBe(true);
      expect((await outbox.list())[0]).toMatchObject({ attempts: 11, lastErrorCode: reply.ok ? undefined : reply.code });
      expect((await outbox.flush()).sent).toBe(1);
    }
  });

  it("server_error (and busy) are TERMINAL after 3 attempts in total: dropped inside the outbox", async () => {
    for (const reply of [SERVER, BUSY]) {
      const { send, calls } = scripted(reply, reply, reply);
      const outbox = await seeded(send, [KEY_A]);
      expect(await outbox.flush()).toMatchObject({ stopped: true, pending: 1 });
      expect(await outbox.flush()).toMatchObject({ stopped: true, pending: 1 });
      expect(await outbox.flush()).toMatchObject({ failed: 1, pending: 0 });
      expect(calls).toHaveLength(3);
      expect(outbox.dropped()).toEqual([{ id: KEY_A, kind: "add_guest", nightId: NIGHT, code: reply.ok ? "" : reply.code }]);
    }
  });

  it("failureVerdict: any 4xx other than 429 drops; access and agreement hold; no signal retries", () => {
    expect(failureVerdict({ code: "night_closed", retryable: false }, 1)).toBe("drop");
    expect(failureVerdict({ code: "invalid_input", retryable: false }, 1)).toBe("drop");
    expect(failureVerdict({ code: "not_found", retryable: false }, 1)).toBe("drop");
    expect(failureVerdict({ code: "forbidden", retryable: false }, 9)).toBe("hold");
    expect(failureVerdict({ code: "not_authenticated", retryable: false }, 9)).toBe("hold");
    expect(failureVerdict({ code: "agreement_required", retryable: false }, 9)).toBe("hold");
    expect(failureVerdict({ code: "agreement_outdated", retryable: false }, 9)).toBe("hold");
    expect(failureVerdict({ code: "rate_limited", retryable: true }, 99)).toBe("retry");
    expect(failureVerdict({ code: "server_error", retryable: true }, 2)).toBe("retry");
    expect(failureVerdict({ code: "server_error", retryable: true }, 3)).toBe("drop");
    expect(failureVerdict({ code: "unknown", retryable: true }, 3)).toBe("drop");
  });

  it("treats a thrown send as a network failure", async () => {
    const outbox = await seeded(scripted(new Error("boom")).send, [KEY_A]);
    await outbox.flush();
    expect((await outbox.list())[0]).toMatchObject({ lastErrorCode: "network" });
  });

  it("DELETES a permanent refusal, remembers only id / kind / night / code, and carries on", async () => {
    const store = createMemoryOutboxStore();
    const { send, calls } = scripted(CLOSED);
    const outbox = await seeded(send, [KEY_A, KEY_B, KEY_C], store);
    const result = await outbox.flush();
    expect(calls).toHaveLength(3);
    expect(result).toEqual({ sent: 2, failed: 1, pending: 0, stopped: false });
    expect(await store.getAll()).toEqual([]);
    expect(outbox.dropped()).toEqual([{ id: KEY_A, kind: "add_guest", nightId: NIGHT, code: "night_closed" }]);
    expect(JSON.stringify(outbox.dropped())).not.toMatch(/Sipho|Exampleson|\+27/);
  });

  it("a refused counter is remembered with its counter and delta (no key, no value)", async () => {
    const outbox = make({ send: scripted(NOT_FOUND).send });
    await outbox.enqueueCounter(NIGHT_2, "healed", 2);
    await outbox.flush();
    expect(outbox.dropped()).toEqual([
      { id: `${counterItemId(NIGHT_2, "healed")}:batch-key-00000001`, kind: "counter", nightId: NIGHT_2, code: "not_found", counterKind: "healed", delta: 2 },
    ]);
  });

  it("invalid_input is permanent: deleted, never sent again", async () => {
    const { send, calls } = scripted(BAD_INPUT);
    const outbox = await seeded(send, [KEY_A]);
    expect((await outbox.flush()).failed).toBe(1);
    await outbox.flush();
    expect(calls).toHaveLength(1);
    expect(await outbox.pendingCount()).toBe(0);
  });

  it("401 / 403 (access lost) and agreement holds keep the item and stop", async () => {
    for (const reply of [FORBIDDEN, SIGNED_OUT, AGREEMENT, AGREEMENT_OUTDATED]) {
      const { send, calls } = scripted(reply);
      const outbox = await seeded(send, [KEY_A, KEY_B]);
      const result = await outbox.flush();
      expect(calls).toHaveLength(1);
      expect(result).toMatchObject({ failed: 0, stopped: true, pending: 2 });
      expect(outbox.dropped()).toEqual([]);
    }
  });

  it("403 agreement_required and 409 agreement_outdated stay PENDING: not dropped, not expired, and they send after acceptance", async () => {
    for (const reply of [AGREEMENT, AGREEMENT_OUTDATED]) {
      const { send, calls } = scripted(reply, reply, { ok: true });
      const outbox = await seeded(send, [KEY_A]);
      expect(await outbox.flush()).toMatchObject({ failed: 0, stopped: true, pending: 1, sent: 0 });
      expect(outbox.dropped()).toEqual([]);
      expect((await outbox.list())[0]).toMatchObject({ id: KEY_A, lastErrorCode: reply.code });
      // Past the 24h expiry the item is still pending (not counted as a terminal failure).
      c.tick(OUTBOX_MAX_AGE_MS + 1);
      expect(await outbox.flush()).toMatchObject({ failed: 0, stopped: true, pending: 1, sent: 0 });
      expect(outbox.dropped()).toEqual([]);
      expect(await outbox.pendingCount()).toBe(1);
      // After the agreement is accepted, the next flush sends it.
      expect(await outbox.flush()).toMatchObject({ sent: 1, failed: 0, pending: 0, stopped: false });
      expect(calls).toHaveLength(3);
      expect(outbox.dropped()).toEqual([]);
    }
  });

  it("sends the same guest idempotency key on every retry", async () => {
    const { send, calls } = scripted(NETWORK, NETWORK);
    const outbox = await seeded(send, [KEY_A]);
    await outbox.flush();
    await outbox.flush();
    await outbox.flush();
    expect(calls.map((i) => (i.kind === "add_guest" ? i.payload.body.idempotencyKey : null))).toEqual([KEY_A, KEY_A, KEY_A]);
  });

  it("shares one run when flush is called twice at once", async () => {
    const { send, calls } = scripted();
    const outbox = await seeded(send, [KEY_A]);
    const [a, b] = await Promise.all([outbox.flush(), outbox.flush()]);
    expect(a).toBe(b);
    expect(calls).toHaveLength(1);
  });

  it("an empty outbox flushes to nothing", async () => {
    expect(await make().flush()).toEqual({ sent: 0, failed: 0, pending: 0, stopped: false });
  });
});

describe("failures list", () => {
  it("keeps refusals for EVERY night, and each can be dismissed", async () => {
    const outbox = make({ send: scripted(CLOSED, NOT_FOUND).send });
    await outbox.enqueueGuest(NIGHT, guest(KEY_A));
    await outbox.enqueueGuest(NIGHT_2, guest(KEY_B));
    await outbox.flush();
    expect(outbox.dropped().map((d) => [d.nightId, d.code])).toEqual([
      [NIGHT, "night_closed"],
      [NIGHT_2, "not_found"],
    ]);
    outbox.dismissDropped(KEY_A);
    expect(outbox.dropped().map((d) => d.id)).toEqual([KEY_B]);
  });
});

describe("discard and clear", () => {
  it("discard removes one item for good", async () => {
    const outbox = make();
    await outbox.enqueueGuest(NIGHT, guest(KEY_A));
    await outbox.discard(KEY_A);
    expect(await outbox.list()).toEqual([]);
  });

  it("clear() empties every item (every user's) and the memory of refusals, and tells listeners", async () => {
    const store = createMemoryOutboxStore();
    const outbox = make({ store, send: scripted(BAD_INPUT, NETWORK).send });
    await outbox.enqueueGuest(NIGHT, guest(KEY_A));
    await outbox.enqueueGuest(NIGHT, guest(KEY_B));
    await outbox.enqueueCounter(NIGHT, "in_room", 9);
    await outbox.flush();
    expect(outbox.dropped()).toHaveLength(1);
    expect(await outbox.pendingCount()).toBe(2);
    const seen: number[] = [];
    outbox.subscribe((n) => seen.push(n));
    await outbox.clear();
    expect(await store.getAll()).toEqual([]);
    expect(await outbox.pendingCount()).toBe(0);
    expect(outbox.dropped()).toEqual([]);
    expect(seen).toEqual([0]);
  });

  it("clearAllOutboxes() empties every outbox made on the page", async () => {
    const a = make();
    const b = make({ ownerUserId: OTHER_USER });
    await a.enqueueGuest(NIGHT, guest(KEY_A));
    await b.enqueueCounter(NIGHT, "healed", 1);
    await clearAllOutboxes();
    expect(await a.pendingCount()).toBe(0);
    expect(await b.pendingCount()).toBe(0);
  });

  it("names the host outbox database, and every name HULC has used for one (clear-data deletes them all)", () => {
    expect(HULC_HOST_OUTBOX_DB).toBe("hulc-host-outbox");
    expect(HULC_LEGACY_CONNECT_OUTBOX_DB).toBe("hulc-connect-outbox");
    expect(HULC_CARD_OUTBOX_DB).toBe("hulc-card-outbox");
    expect([...HULC_OUTBOX_DB_NAMES]).toEqual(["hulc-host-outbox", "hulc-card-outbox", "hulc-connect-outbox", "hulc-outbox"]);
  });

  it("flushAllOutboxes flushes every live outbox, and gives up after the timeout", async () => {
    vi.useFakeTimers();
    try {
      const sent: string[] = [];
      const fast = createOutbox({
        store: createMemoryOutboxStore(),
        ownerUserId: "user-a",
        send: async (item) => {
          sent.push(item.id);
          return { ok: true };
        },
      });
      await fast.enqueueGuest("night-1", { idempotencyKey: KEY_A, firstName: "Lerato" });
      const slow = createOutbox({ store: createMemoryOutboxStore(), ownerUserId: "user-a", send: () => new Promise(() => undefined) });
      await slow.enqueueGuest("night-1", { idempotencyKey: KEY_B, firstName: "Sipho" });
      const done = vi.fn();
      void flushAllOutboxes(3000).then(done);
      await vi.advanceTimersByTimeAsync(10);
      expect(sent).toContain(KEY_A);
      expect(done).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(3000);
      expect(done).toHaveBeenCalled();
      await fast.clear();
      await slow.clear();
    } finally {
      vi.useRealTimers();
    }
  });

  it("deleteLegacyConnectOutbox deletes the old card queue, and never throws", () => {
    const deleteDatabase = vi.fn();
    deleteLegacyConnectOutbox({ deleteDatabase });
    expect(deleteDatabase).toHaveBeenCalledWith("hulc-connect-outbox");
    expect(() =>
      deleteLegacyConnectOutbox({
        deleteDatabase: () => {
          throw new Error("denied");
        },
      })
    ).not.toThrow();
    expect(() => deleteLegacyConnectOutbox(null)).not.toThrow();
  });
});

describe("subscribe", () => {
  it("reports the pending count after enqueue, sum, send and refusal", async () => {
    const outbox = make({ send: scripted({ ok: true }, CLOSED).send });
    const seen: number[] = [];
    const stop = outbox.subscribe((n) => seen.push(n));
    await outbox.enqueueCounter(NIGHT, "in_room", 1);
    await outbox.enqueueCounter(NIGHT, "in_room", 1);
    await outbox.enqueueGuest(NIGHT, guest(KEY_A));
    await outbox.flush();
    stop();
    await outbox.enqueueGuest(NIGHT, guest(KEY_B));
    expect(seen).toEqual([1, 1, 2, 1, 0]);
  });
});

describe("sendWithApi", () => {
  const ok = async (): Promise<ApiResult<never>> => ({ ok: true, data: undefined as never });

  it("routes each kind to its endpoint: guests with their body, counters as {kind, delta, idempotencyKey}", async () => {
    const api = { addGuest: vi.fn(ok), bumpCount: vi.fn(ok) };
    const outbox = make({ send: sendWithApi(api) });
    await outbox.enqueueGuest(NIGHT, guest(KEY_B));
    await outbox.enqueueCounter(NIGHT, "need_prayer", 4);
    await outbox.flush();
    expect(api.addGuest).toHaveBeenCalledWith(NIGHT, guest(KEY_B));
    expect(api.bumpCount).toHaveBeenCalledWith(NIGHT, { kind: "need_prayer", delta: 4, idempotencyKey: "batch-key-00000001" });
  });

  it("passes failures through with their code and retryable flag", async () => {
    const fail = async (): Promise<ApiResult<never>> => ({ ok: false, code: "offline", retryable: true });
    const outbox = make({ send: sendWithApi({ addGuest: fail, bumpCount: fail }) });
    await outbox.enqueueGuest(NIGHT, guest(KEY_A));
    const result = await outbox.flush();
    expect(result.stopped).toBe(true);
    expect((await outbox.list())[0]).toMatchObject({ lastErrorCode: "offline" });
  });
});

describe("tapCounter: live delta, offline batch", () => {
  const COUNTS: HulcCounts = { in_room: 41, gave_life: 3, recommitted: 2, healed: 1, need_prayer: 4 };
  const okCounts = async (): Promise<ApiResult<HulcCounts>> => ({ ok: true, data: COUNTS });
  const offline = async (): Promise<ApiResult<HulcCounts>> => ({ ok: false, code: "offline", retryable: true });

  function setup(bump: (nightId: string, body: { kind: string; delta: number; idempotencyKey?: string }) => Promise<ApiResult<HulcCounts>>) {
    const unused = async (): Promise<ApiResult<never>> => ({ ok: true, data: undefined as never });
    const api = { addGuest: vi.fn(unused), bumpCount: vi.fn(bump) };
    const outbox = make({ send: sendWithApi(api) });
    return { api, outbox };
  }

  it("a live tap sends {kind, delta} with NO key, and queues nothing (unchanged)", async () => {
    const { api, outbox } = setup(okCounts);
    const result = await tapCounter({ api, outbox, nightId: NIGHT, kind: "in_room", delta: 1 });
    expect(result).toEqual({ via: "live", ok: true, value: 41 });
    expect(api.bumpCount).toHaveBeenCalledWith(NIGHT, { kind: "in_room", delta: 1 });
    expect(api.bumpCount.mock.calls[0]![1]).not.toHaveProperty("idempotencyKey");
    expect(await outbox.list()).toEqual([]);
  });

  it("a failed live delta joins the open batch for that counter", async () => {
    const { api, outbox } = setup(offline);
    expect(await tapCounter({ api, outbox, nightId: NIGHT, kind: "in_room", delta: 1 })).toEqual({ via: "outbox" });
    const [item] = await outbox.list();
    expect(item).toMatchObject({ id: counterItemId(NIGHT, "in_room"), kind: "counter", payload: { nightId: NIGHT, kind: "in_room", delta: 1 } });
    expect(item!.payload).not.toHaveProperty("value");
  });

  it("while a change is waiting, taps skip the live call and are summed", async () => {
    const { api, outbox } = setup(offline);
    await tapCounter({ api, outbox, nightId: NIGHT, kind: "healed", delta: 1 });
    await tapCounter({ api, outbox, nightId: NIGHT, kind: "healed", delta: 1 });
    await tapCounter({ api, outbox, nightId: NIGHT, kind: "healed", delta: 1 });
    await tapCounter({ api, outbox, nightId: NIGHT, kind: "healed", delta: -1 });
    expect(api.bumpCount).toHaveBeenCalledTimes(1);
    const items = await outbox.list();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ payload: { kind: "healed", delta: 2 } });
  });

  it("the replay is one {kind, delta, idempotencyKey}; the live call never had a key", async () => {
    let online = false;
    const { api, outbox } = setup(async () => (online ? okCounts() : offline()));
    await tapCounter({ api, outbox, nightId: NIGHT, kind: "in_room", delta: 1 });
    await tapCounter({ api, outbox, nightId: NIGHT, kind: "in_room", delta: 1 });
    online = true;
    await outbox.flush();
    expect(api.bumpCount.mock.calls.map((call) => call[1])).toEqual([
      { kind: "in_room", delta: 1 },
      { kind: "in_room", delta: 2, idempotencyKey: "batch-key-00000001" },
    ]);
    expect(await outbox.list()).toEqual([]);
  });

  it("busy, 429 and 5xx also go to the batch; a refusal for good queues nothing", async () => {
    for (const code of ["busy", "rate_limited", "server_error"] as const) {
      const { api, outbox } = setup(async () => ({ ok: false, code, retryable: true }));
      expect(await tapCounter({ api, outbox, nightId: NIGHT, kind: "gave_life", delta: 1 }), code).toEqual({ via: "outbox" });
    }
    const { api, outbox } = setup(async () => ({ ok: false, code: "night_closed", retryable: false, status: 409 }));
    expect(await tapCounter({ api, outbox, nightId: NIGHT, kind: "gave_life", delta: 1 })).toEqual({
      via: "live",
      ok: false,
      code: "night_closed",
    });
    expect(await outbox.list()).toEqual([]);
  });

  it("on the wire (real API client, real key maker): a live tap is sent ONCE as exactly {kind, delta}; the batch is ONE summed delta with ONE key matching the contract, reused on retry", async () => {
    const bodies: unknown[] = [];
    const replies: Array<() => Response> = [
      // The live tap: a 500. It is NOT retried (a re-sent tap would count twice): it moves to the batch.
      () => new Response(JSON.stringify({ code: "server_error", error: "Server words" }), { status: 500 }),
      // The batch's first send: no signal.
      () => {
        throw new TypeError("Failed to fetch");
      },
      // The retry: a repeat of a key answers the result stored for it; whatever comes back is shown.
      () => new Response(JSON.stringify({ counts: { ...COUNTS, in_room: 7 } }), { status: 200 }),
    ];
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return replies.shift()!();
    });
    const api = createHulcApi({ fetch, isOnline: () => true });
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: sendWithApi(api), ownerUserId: USER });

    expect(await tapCounter({ api, outbox, nightId: NIGHT, kind: "in_room", delta: 1 })).toEqual({ via: "outbox" });
    expect(fetch).toHaveBeenCalledTimes(1);
    await tapCounter({ api, outbox, nightId: NIGHT, kind: "in_room", delta: 1 });
    await tapCounter({ api, outbox, nightId: NIGHT, kind: "in_room", delta: 1 });
    expect(fetch).toHaveBeenCalledTimes(1); // waiting taps skip the live call

    await outbox.flush(); // no signal: kept, sealed with its key
    await outbox.flush(); // sent again with the SAME key
    expect(await outbox.list()).toEqual([]);

    expect(bodies).toHaveLength(3);
    expect(bodies[0]).toEqual({ kind: "in_room", delta: 1 });
    expect(Object.keys(bodies[0] as object).sort()).toEqual(["delta", "kind"]);
    const [first, retry] = bodies.slice(1) as Array<{ kind: string; delta: number; idempotencyKey: string }>;
    expect(first).toEqual({ kind: "in_room", delta: 3, idempotencyKey: first!.idempotencyKey });
    expect(Object.keys(first!).sort()).toEqual(["delta", "idempotencyKey", "kind"]);
    expect(first!.idempotencyKey).toMatch(/^[A-Za-z0-9_-]{16,100}$/);
    expect(retry).toEqual(first);
    for (const body of bodies) expect(body).not.toHaveProperty("value");
  });
});

describe("the generated key", () => {
  it("newIdempotencyKey always matches ^[A-Za-z0-9_-]{16,100}$ (with and without crypto.randomUUID)", () => {
    for (let i = 0; i < 50; i++) expect(newIdempotencyKey()).toMatch(/^[A-Za-z0-9_-]{16,100}$/);
    vi.stubGlobal("crypto", { getRandomValues: (b: Uint8Array) => b.fill(7) });
    try {
      expect(newIdempotencyKey()).toMatch(/^[A-Za-z0-9_-]{16,100}$/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("stores", () => {
  it("memory store returns copies, and clear() empties it", async () => {
    const store = createMemoryOutboxStore();
    const outbox = make({ store });
    await outbox.enqueueGuest(NIGHT, guest(KEY_A));
    const [first] = await store.getAll();
    if (first!.kind === "add_guest") first!.payload.body.firstName = "Changed";
    const [again] = await store.getAll();
    expect(again!.kind === "add_guest" ? again!.payload.body.firstName : null).toBe("Sipho");
    await store.clear();
    expect(await store.getAll()).toEqual([]);
  });

  it("idb store falls back to memory without IndexedDB (SSR, old browsers), and clear() empties the fallback", async () => {
    const store = createIdbOutboxStore("test");
    const outbox = make({ store });
    await outbox.enqueueGuest(NIGHT, guest(KEY_A));
    expect(await outbox.pendingCount()).toBe(1);
    await store.clear();
    expect(await outbox.pendingCount()).toBe(0);
  });

  it("idb store falls back to memory when opening throws, and clear() still empties it", async () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("indexedDB", {
      open: () => {
        throw new Error("denied");
      },
    });
    try {
      const store = createIdbOutboxStore("test");
      const outbox = make({ store });
      await outbox.enqueueGuest(NIGHT, guest(KEY_A));
      expect(await outbox.pendingCount()).toBe(1);
      await outbox.clear();
      expect(await outbox.pendingCount()).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
