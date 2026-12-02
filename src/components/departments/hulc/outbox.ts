/**
 * Offline outbox for connect cards, host add-guest and counter changes.
 *
 * Items wait here until `send` (injected by the caller; see sendWithApi) succeeds. The outbox
 * never calls fetch itself.
 *
 * - Connect cards and added guests are one item each, keyed by the body's idempotencyKey, so a
 *   repeat after a lost reply is answered "already saved" (201) by the server.
 * - Counters: a live tap is sent straight away as {kind, delta} (atomic on the server, but NOT
 *   idempotent), see tapCounter. Only when that fails for want of signal does the counter go
 *   in the outbox, as the ABSOLUTE number the screen shows, and it is replayed as
 *   {kind, value}. Deltas are never stored or replayed. Items COALESCE by (nightId, kind): a
 *   newer value replaces the pending one, so only the latest number is sent.
 */
import type { HulcAddGuestBody, HulcConnectBody, HulcCountKind } from "@/lib/hulc/contract";
import type { ApiResult, HulcApi } from "./api";
import { RETRYABLE_CODES, type HulcUiCode } from "./errors";

/** Always an absolute value. Never a delta. */
export type CounterPayload = { nightId: string; kind: HulcCountKind; value: number };
export type GuestPayload = { nightId: string; body: HulcAddGuestBody };

export type OutboxPayloads = {
  connect: HulcConnectBody;
  add_guest: GuestPayload;
  counter: CounterPayload;
};

export type OutboxKind = keyof OutboxPayloads;
export type OutboxStatus = "pending" | "failed";

interface OutboxItemBase<K extends OutboxKind> {
  /** The body's idempotencyKey (connect, add_guest) or counter:<nightId>:<kind>. */
  id: string;
  kind: K;
  payload: OutboxPayloads[K];
  /** Epoch ms. Strictly increasing within one outbox, so order is stable. */
  createdAt: number;
  /** Bumped whenever a counter is replaced, so a send of an older value never removes a newer one. */
  rev: number;
  attempts: number;
  status: OutboxStatus;
  lastErrorCode?: HulcUiCode;
}

export type OutboxItem = { [K in OutboxKind]: OutboxItemBase<K> }[OutboxKind];

export type SendResult = { ok: true } | { ok: false; code: HulcUiCode; retryable: boolean };

export type OutboxSend = (item: OutboxItem) => Promise<SendResult>;

export interface OutboxStore {
  getAll(): Promise<OutboxItem[]>;
  put(item: OutboxItem): Promise<void>;
  delete(id: string): Promise<void>;
}

export interface FlushResult {
  sent: number;
  failed: number;
  /** Still pending after this flush. */
  pending: number;
  /** Stopped early on a retryable failure. */
  stopped: boolean;
}

export type OutboxListener = (pendingCount: number) => void;

export interface Outbox {
  /** A connect card. Its idempotencyKey is the id; the same key again is a no-op. */
  enqueueConnect(body: HulcConnectBody): Promise<OutboxItem>;
  /** A guest the host added. Its idempotencyKey is the id; the same key again is a no-op. */
  enqueueGuest(nightId: string, body: HulcAddGuestBody): Promise<OutboxItem>;
  /** The counter's new ABSOLUTE value. Replaces any pending value for the same night and kind. */
  enqueueCounter(nightId: string, kind: HulcCountKind, value: number): Promise<OutboxItem>;
  pendingCount(): Promise<number>;
  list(): Promise<OutboxItem[]>;
  flush(): Promise<FlushResult>;
  /** Puts a failed item back in the queue. */
  retry(id: string): Promise<void>;
  /** Removes an item for good (a failed one the person has seen). */
  discard(id: string): Promise<void>;
  /** Called with the pending count after every change. Returns an unsubscribe. */
  subscribe(listener: OutboxListener): () => void;
}

// ---------------------------------------------------------------------------
// Ids
// ---------------------------------------------------------------------------

/** Backend's idempotency key shape: 16–100 of [A-Za-z0-9_-]. A v4 UUID (36 chars) fits. */
export const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{16,100}$/;

export function isIdempotencyKey(value: unknown): value is string {
  return typeof value === "string" && IDEMPOTENCY_KEY.test(value);
}

export function newIdempotencyKey(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function counterItemId(nightId: string, kind: HulcCountKind): string {
  return `counter:${nightId}:${kind}`;
}

// ---------------------------------------------------------------------------
// Stores
// ---------------------------------------------------------------------------

function clone<T>(value: T): T {
  return typeof structuredClone === "function" ? structuredClone(value) : (JSON.parse(JSON.stringify(value)) as T);
}

export function createMemoryOutboxStore(): OutboxStore {
  const items = new Map<string, OutboxItem>();
  return {
    async getAll() {
      return Array.from(items.values(), clone);
    },
    async put(item) {
      items.set(item.id, clone(item));
    },
    async delete(id) {
      items.delete(id);
    },
  };
}

const IDB_STORE = "items";

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * IndexedDB-backed store. Safe on the server and in browsers without IndexedDB
 * (or where opening it fails, e.g. some private modes): it falls back to memory.
 */
export function createIdbOutboxStore(dbName = "hulc-outbox"): OutboxStore {
  const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  const memory = createMemoryOutboxStore();
  if (typeof window === "undefined" || !idb) return memory;

  let dbPromise: Promise<IDBDatabase | null> | null = null;
  function open(): Promise<IDBDatabase | null> {
    if (!dbPromise) {
      dbPromise = new Promise<IDBDatabase | null>((resolve) => {
        try {
          const req = idb!.open(dbName, 1);
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(IDB_STORE)) {
              req.result.createObjectStore(IDB_STORE, { keyPath: "id" });
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
          req.onblocked = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    }
    return dbPromise;
  }

  async function withStore<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => Promise<T>,
    fallback: () => Promise<T>
  ): Promise<T> {
    const db = await open();
    if (!db) return fallback();
    try {
      const tx = db.transaction(IDB_STORE, mode);
      const result = await run(tx.objectStore(IDB_STORE));
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      return result;
    } catch {
      return fallback();
    }
  }

  return {
    getAll: () => withStore("readonly", (s) => request(s.getAll() as IDBRequest<OutboxItem[]>), memory.getAll),
    put: (item) =>
      withStore(
        "readwrite",
        async (s) => {
          await request(s.put(item));
        },
        () => memory.put(item)
      ),
    delete: (id) =>
      withStore(
        "readwrite",
        async (s) => {
          await request(s.delete(id));
        },
        () => memory.delete(id)
      ),
  };
}

// ---------------------------------------------------------------------------
// Sending through the API
// ---------------------------------------------------------------------------

function toSendResult(result: ApiResult<unknown>): SendResult {
  return result.ok ? { ok: true } : { ok: false, code: result.code, retryable: result.retryable };
}

/**
 * The outbox's `send`, wired to the HULC API client. A 201 repeat is a success like any other.
 * Counters replay as {kind, value} (idempotent), never as a delta.
 */
export function sendWithApi(api: Pick<HulcApi, "connect" | "addGuest" | "setCount">): OutboxSend {
  return async (item) => {
    switch (item.kind) {
      case "connect":
        return toSendResult(await api.connect(item.payload));
      case "add_guest":
        return toSendResult(await api.addGuest(item.payload.nightId, item.payload.body));
      case "counter":
        return toSendResult(
          await api.setCount(item.payload.nightId, { kind: item.payload.kind, value: item.payload.value })
        );
    }
  };
}

// ---------------------------------------------------------------------------
// A live counter tap
// ---------------------------------------------------------------------------

export type CounterTapResult =
  /** Sent live; `value` is the server's new count for that kind. */
  | { via: "live"; ok: true; value: number }
  /** Refused for good (night_closed, forbidden, …). Nothing was queued. */
  | { via: "live"; ok: false; code: HulcUiCode }
  /** No signal (or a value is already waiting): the shown number is in the outbox. */
  | { via: "outbox"; value: number };

export interface CounterTap {
  api: Pick<HulcApi, "bumpCount">;
  outbox: Pick<Outbox, "list" | "enqueueCounter">;
  nightId: string;
  kind: HulcCountKind;
  /** +1 or -1 from a tap. */
  delta: number;
  /** The number the screen shows for this kind NOW (read when it's needed, so it's the latest). */
  shownValue: () => number;
}

/**
 * One tap. Sends {kind, delta} live. If that fails for want of signal (or a 5xx / 429 / busy),
 * the number the screen shows is queued as an absolute value instead; the delta is dropped,
 * never stored. While a value for this counter is already waiting, the tap goes straight to
 * the outbox too, so a live delta can't land between two absolute values.
 */
export async function tapCounter({ api, outbox, nightId, kind, delta, shownValue }: CounterTap): Promise<CounterTapResult> {
  const id = counterItemId(nightId, kind);
  const waiting = (await outbox.list()).some((item) => item.id === id && item.status === "pending");
  if (!waiting) {
    const result = await api.bumpCount(nightId, { kind, delta });
    if (result.ok) return { via: "live", ok: true, value: result.data[kind] };
    if (!(result.retryable || RETRYABLE_CODES.has(result.code))) return { via: "live", ok: false, code: result.code };
  }
  const value = Math.max(0, Math.floor(shownValue()));
  await outbox.enqueueCounter(nightId, kind, value);
  return { via: "outbox", value };
}

// ---------------------------------------------------------------------------
// Outbox
// ---------------------------------------------------------------------------

export interface CreateOutboxOptions {
  store: OutboxStore;
  send: OutboxSend;
  now?: () => number;
  /** After this many retryable failures an item is marked failed. Default 10. */
  maxAttempts?: number;
}

function byAge(a: OutboxItem, b: OutboxItem): number {
  return a.createdAt - b.createdAt;
}

export function createOutbox({ store, send, now = () => Date.now(), maxAttempts = 10 }: CreateOutboxOptions): Outbox {
  const listeners = new Set<OutboxListener>();
  // Store operations run one at a time so enqueue/flush can't interleave.
  let chain: Promise<unknown> = Promise.resolve();
  let flushing: Promise<FlushResult> | null = null;

  function serial<T>(task: () => Promise<T>): Promise<T> {
    const next = chain.then(task, task);
    chain = next.catch(() => undefined);
    return next;
  }

  async function countPending(): Promise<number> {
    const all = await store.getAll();
    return all.filter((item) => item.status === "pending").length;
  }

  async function notify(): Promise<void> {
    if (listeners.size === 0) return;
    const count = await countPending();
    for (const listener of listeners) listener(count);
  }

  async function sendOne(item: OutboxItem): Promise<SendResult> {
    try {
      return await send(clone(item));
    } catch {
      return { ok: false, code: "network", retryable: true };
    }
  }

  /** The stored copy, if it is still the revision that was sent. */
  async function sameRevision(item: OutboxItem): Promise<OutboxItem | null> {
    const stored = (await store.getAll()).find((i) => i.id === item.id);
    return stored && stored.rev === item.rev ? stored : null;
  }

  /** Items queued (or replaced) while a pass runs are picked up by another pass, up to a few. */
  async function runFlush(): Promise<FlushResult> {
    const total: FlushResult = { sent: 0, failed: 0, pending: 0, stopped: false };
    for (let pass = 0; pass < 5; pass++) {
      const result = await runPass();
      total.sent += result.sent;
      total.failed += result.failed;
      total.pending = result.pending;
      total.stopped = result.stopped;
      if (result.stopped || result.pending === 0 || result.sent + result.failed === 0) break;
    }
    return total;
  }

  async function runPass(): Promise<FlushResult> {
    let sent = 0;
    let failed = 0;
    let stopped = false;
    const queue = (await serial(() => store.getAll())).filter((i) => i.status === "pending").sort(byAge);
    for (const item of queue) {
      const result = await sendOne(item);
      if (result.ok) {
        // A newer counter value queued while this one was in flight stays pending.
        await serial(async () => {
          if (await sameRevision(item)) await store.delete(item.id);
        });
        sent++;
        await notify();
        continue;
      }
      const retryable = result.retryable || RETRYABLE_CODES.has(result.code);
      const attempts = item.attempts + 1;
      if (retryable && attempts < maxAttempts) {
        await serial(async () => {
          if (await sameRevision(item)) await store.put({ ...item, attempts, lastErrorCode: result.code });
        });
        stopped = true;
        break;
      }
      const marked = await serial(async () => {
        if (!(await sameRevision(item))) return false;
        await store.put({ ...item, attempts, status: "failed", lastErrorCode: result.code });
        return true;
      });
      if (marked) failed++;
      await notify();
      if (retryable) {
        // Gave up on this one after too many tries; the network is still bad, so stop.
        stopped = true;
        break;
      }
    }
    const pending = await serial(countPending);
    return { sent, failed, pending, stopped };
  }

  /** Adds an item, or (coalesce) replaces the pending payload of the same id. */
  async function put<K extends OutboxKind>(
    kind: K,
    id: string,
    payload: OutboxPayloads[K],
    coalesce: boolean
  ): Promise<OutboxItem> {
    const { item, changed } = await serial(async () => {
      const all = await store.getAll();
      const existing = all.find((i) => i.id === id);
      if (existing && !coalesce) return { item: existing, changed: false };
      if (existing) {
        const replaced = {
          ...existing,
          payload: clone(payload),
          rev: existing.rev + 1,
          attempts: 0,
          status: "pending",
          lastErrorCode: undefined,
        } as OutboxItem;
        await store.put(replaced);
        return { item: replaced, changed: true };
      }
      const latest = all.reduce((max, i) => Math.max(max, i.createdAt), -Infinity);
      const created = {
        id,
        kind,
        payload: clone(payload),
        createdAt: Math.max(now(), latest + 1),
        rev: 0,
        attempts: 0,
        status: "pending",
      } as OutboxItem;
      await store.put(created);
      return { item: created, changed: true };
    });
    if (changed) await notify();
    return item;
  }

  return {
    enqueueConnect: (body) => put("connect", body.idempotencyKey, body, false),
    enqueueGuest: (nightId, body) => put("add_guest", body.idempotencyKey, { nightId, body }, false),
    enqueueCounter: (nightId, kind, value) =>
      put("counter", counterItemId(nightId, kind), { nightId, kind, value: Math.max(0, Math.floor(value)) }, true),

    pendingCount: () => serial(countPending),

    async list() {
      const all = await serial(() => store.getAll());
      return all.sort(byAge);
    },

    flush() {
      if (!flushing) {
        flushing = runFlush().finally(() => {
          flushing = null;
        });
      }
      return flushing;
    },

    async retry(id) {
      await serial(async () => {
        const item = (await store.getAll()).find((i) => i.id === id);
        if (item && item.status === "failed") await store.put({ ...item, status: "pending", attempts: 0 });
      });
      await notify();
    },

    async discard(id) {
      await serial(() => store.delete(id));
      await notify();
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
