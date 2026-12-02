/**
 * Offline outbox for the HOST's night: added guests and counter changes. (The public connect
 * card has its own, smaller queue in card-outbox.ts, which reuses this file's stores.)
 *
 * Items wait here until `send` (injected by the caller; see sendWithApi) succeeds. The outbox
 * never calls fetch itself.
 *
 * What an item holds is only what must be replayed:
 * - An added guest: { nightId, body } where body carries its idempotencyKey, so a repeat after
 *   a lost reply is answered 201 by the server and never saved twice.
 * - A counter change: { nightId, kind, delta }. A live tap is sent straight away as
 *   {kind, delta} with NO key (tapCounter). Only a tap that can't go live (no signal, or a
 *   retryable failure) lands here, SUMMED into one open batch per (nightId, kind). When a
 *   replay first starts, the open batch is SEALED: it gets its idempotencyKey then, and keeps
 *   that key on every retry (a repeated key is a no-op on the server, Backend delta 3). Taps
 *   made while a sealed batch is in flight start a new open batch, so nothing is lost or
 *   counted twice. A batch that sums to 0 is dropped; one beyond ±1000 (the route's limit) is
 *   split into several sealed batches, each with its own key. Absolute values are never sent.
 *
 * Every item belongs to ONE user (ownerUserId). An outbox only lists, counts and replays its
 * own user's items, and deletes anyone else's when it opens. Sign-out or a user switch clears
 * everything (clearHulcData).
 *
 * An item is DELETED as soon as it is sent, and also, inside the outbox's own pass:
 *   - when the server refuses it for good: any 4xx other than 429, and server_error / busy
 *     after 3 attempts in total;
 *   - when it is more than 24 hours old.
 * Nothing keeps a copy of a guest's name or number after that: what is remembered of a refusal
 * is its kind, night, code (and a counter's kind and delta), in memory only (dropped()).
 * 401 / 403 forbidden / not_authenticated keep the item and stop: access is gone, and the page
 * clears everything (clearHulcData). 403 agreement_required keeps the item PENDING (not dropped,
 * not expired, not a terminal failure): it sends once the volunteer agreement is accepted.
 * Wrong agreement version is 400 invalid_input on POST /agreement, not 409 agreement_outdated,
 * so that reserved code is not a hold key (a 403 agreement_required still holds the queue).
 */
import type { HulcAddGuestBody, HulcCountKind } from "@/lib/hulc/contract";
import { hulcCountBody, type ApiResult, type HulcApi } from "./api";
import type { HulcUiCode } from "./errors";

/**
 * A summed counter change. `idempotencyKey` is set when the batch is sealed (a replay starts);
 * until then the batch is open and still taking taps.
 */
export type CounterPayload = { nightId: string; kind: HulcCountKind; delta: number; idempotencyKey?: string };
/** A queued guest always carries its idempotency key (replays must be safe). */
export type QueuedGuestBody = HulcAddGuestBody & { idempotencyKey: string };
export type GuestPayload = { nightId: string; body: QueuedGuestBody };

export type OutboxPayloads = {
  add_guest: GuestPayload;
  counter: CounterPayload;
};

export type OutboxKind = keyof OutboxPayloads;

interface OutboxItemBase<K extends OutboxKind> {
  /** The body's idempotencyKey (add_guest), counter:<nightId>:<kind> (an open batch) or counter:<nightId>:<kind>:<key> (sealed). */
  id: string;
  kind: K;
  payload: OutboxPayloads[K];
  /** The signed-in user who made it. Only their outbox replays it. */
  ownerUserId: string;
  /** Epoch ms. Strictly increasing within one outbox, so order is stable. Also the 24 h expiry clock. */
  createdAt: number;
  /** Bumped whenever an open batch takes another tap, so a stale write never wins. */
  rev: number;
  attempts: number;
  lastErrorCode?: HulcUiCode;
}

export type OutboxItem = { [K in OutboxKind]: OutboxItemBase<K> }[OutboxKind];

/** A refused (or expired) item, remembered in memory only: no names, numbers or bodies. */
export interface DroppedItem {
  id: string;
  kind: OutboxKind;
  nightId: string;
  code: HulcUiCode;
  /** Counters only: which counter, and by how much. */
  counterKind?: HulcCountKind;
  delta?: number;
}

export type SendResult = { ok: true } | { ok: false; code: HulcUiCode; retryable: boolean };

export type OutboxSend = (item: OutboxItem) => Promise<SendResult>;

/** Generic over the item so the connect card's outbox (card-outbox.ts) reuses the same store. */
export interface OutboxStore<T extends { id: string } = OutboxItem> {
  getAll(): Promise<T[]>;
  put(item: T): Promise<void>;
  delete(id: string): Promise<void>;
  /** Removes every item (IndexedDB and the in-memory fallback). */
  clear(): Promise<void>;
}

export interface FlushResult {
  sent: number;
  /** Refused for good (or expired) and deleted during this flush. */
  failed: number;
  /** Still pending after this flush. */
  pending: number;
  /** Stopped early on a retryable failure, or because access was lost. */
  stopped: boolean;
}

export type OutboxListener = (pendingCount: number) => void;

export interface Outbox {
  /** A guest the host added. Its idempotencyKey is the id; the same key again is a no-op. */
  enqueueGuest(nightId: string, body: QueuedGuestBody): Promise<OutboxItem>;
  /**
   * A tap that couldn't go live: added to the open batch for (nightId, kind). Null when the
   * batch now sums to 0 (it is dropped) or the delta is 0.
   */
  enqueueCounter(nightId: string, kind: HulcCountKind, delta: number): Promise<OutboxItem | null>;
  pendingCount(): Promise<number>;
  list(): Promise<OutboxItem[]>;
  flush(): Promise<FlushResult>;
  /** Removes an item for good. */
  discard(id: string): Promise<void>;
  /** Items refused for good (or expired) since the last clear, every night (memory only). */
  dropped(): DroppedItem[];
  /** Forgets one refusal (the host has seen it). */
  dismissDropped(id: string): void;
  /** Empties the outbox: every item (every user's), and the memory of refusals. */
  clear(): Promise<void>;
  /** Called with the pending count after every change. Returns an unsubscribe. */
  subscribe(listener: OutboxListener): () => void;
}

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

/** Items older than this are dropped inside the outbox's own pass. */
export const OUTBOX_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** The counts route takes 1 <= |delta| <= 1000; bigger batches are split. */
export const COUNT_DELTA_LIMIT = 1000;
/** server_error / busy: attempts in total before the item is dropped. */
export const LIMITED_RETRY_ATTEMPTS = 3;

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

/** The open (unsealed) batch for one counter on one night. */
export function counterItemId(nightId: string, kind: HulcCountKind): string {
  return `counter:${nightId}:${kind}`;
}

/** A sealed batch: its key is part of the id, so two batches for one counter never collide. */
export function sealedCounterItemId(nightId: string, kind: HulcCountKind, key: string): string {
  return `${counterItemId(nightId, kind)}:${key}`;
}

/** Splits a delta into chunks within ±COUNT_DELTA_LIMIT, same sign. 0 gives []. */
export function splitDelta(delta: number): number[] {
  const whole = Math.trunc(delta);
  if (whole === 0) return [];
  const sign = Math.sign(whole);
  let left = Math.abs(whole);
  const chunks: number[] = [];
  while (left > 0) {
    const step = Math.min(left, COUNT_DELTA_LIMIT);
    chunks.push(sign * step);
    left -= step;
  }
  return chunks;
}

// ---------------------------------------------------------------------------
// Stores
// ---------------------------------------------------------------------------

/** The host outbox's IndexedDB database (one per purpose; items carry their owner). */
export const HULC_HOST_OUTBOX_DB = "hulc-host-outbox";
/**
 * The connect card's first queue (it kept the card token in each item). Never written any
 * more; any leftover is deleted. The card's current queue is HULC_CARD_OUTBOX_DB.
 */
export const HULC_LEGACY_CONNECT_OUTBOX_DB = "hulc-connect-outbox";
/** The connect card's queue (card-outbox.ts): no token, no user, 24 h at most. */
export const HULC_CARD_OUTBOX_DB = "hulc-card-outbox";
/** Every outbox database name HULC has used, so clearing finds old ones too. */
export const HULC_OUTBOX_DB_NAMES = [HULC_HOST_OUTBOX_DB, HULC_CARD_OUTBOX_DB, HULC_LEGACY_CONNECT_OUTBOX_DB, "hulc-outbox"] as const;

/**
 * Best effort: deletes the connect card's first queue database, which may still hold a card
 * (with its token) typed on an older version. Never throws.
 */
export function deleteLegacyConnectOutbox(
  idb: Pick<IDBFactory, "deleteDatabase"> | null | undefined = (globalThis as { indexedDB?: IDBFactory }).indexedDB
): void {
  try {
    idb?.deleteDatabase(HULC_LEGACY_CONNECT_OUTBOX_DB);
  } catch {
    // Nothing to do: a browser that refuses has nothing we could delete either.
  }
}

function clone<T>(value: T): T {
  return typeof structuredClone === "function" ? structuredClone(value) : (JSON.parse(JSON.stringify(value)) as T);
}

export function createMemoryOutboxStore<T extends { id: string } = OutboxItem>(): OutboxStore<T> {
  const items = new Map<string, T>();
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
    async clear() {
      items.clear();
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
 * The connection closes itself when another tab (or clearHulcData) deletes the database,
 * and reopens on the next use.
 */
export function createIdbOutboxStore<T extends { id: string } = OutboxItem>(dbName: string = HULC_HOST_OUTBOX_DB): OutboxStore<T> {
  const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  const memory = createMemoryOutboxStore<T>();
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
          req.onsuccess = () => {
            const db = req.result;
            db.onversionchange = () => {
              db.close();
              dbPromise = null;
            };
            resolve(db);
          };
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
    getAll: () => withStore("readonly", (s) => request(s.getAll() as IDBRequest<T[]>), memory.getAll),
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
    async clear() {
      // Both: whatever the fallback held, and the database.
      await memory.clear();
      await withStore(
        "readwrite",
        async (s) => {
          await request(s.clear());
        },
        async () => undefined
      );
    },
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
 * Counters replay as {kind, delta, idempotencyKey} (a sealed batch), never as a value.
 */
export function sendWithApi(api: Pick<HulcApi, "addGuest" | "bumpCount">): OutboxSend {
  return async (item) => {
    switch (item.kind) {
      case "add_guest":
        return toSendResult(await api.addGuest(item.payload.nightId, item.payload.body));
      case "counter": {
        const { nightId, kind, delta, idempotencyKey } = item.payload;
        // hulcCountBody omits the key field entirely when it is missing: never null/undefined.
        return toSendResult(await api.bumpCount(nightId, hulcCountBody(kind, delta, idempotencyKey)));
      }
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
  /** No signal (or a change for this counter is already waiting): the delta is in the outbox. */
  | { via: "outbox" };

export interface CounterTap {
  api: Pick<HulcApi, "bumpCount">;
  outbox: Pick<Outbox, "list" | "enqueueCounter">;
  nightId: string;
  kind: HulcCountKind;
  /** +1 or -1 from a tap. */
  delta: number;
}

/** A live tap that failed for one of these goes in the outbox. */
const QUEUE_TAP_CODES: ReadonlySet<HulcUiCode> = new Set<HulcUiCode>(["offline", "network"]);

export function isQueuedCounterFor(item: OutboxItem, nightId: string, kind: HulcCountKind): boolean {
  return item.kind === "counter" && item.payload.nightId === nightId && item.payload.kind === kind;
}

/**
 * One tap. Sends {kind, delta} live, with no key. If that fails for want of signal (or any
 * retryable failure: 5xx, 429, busy), the delta joins the open batch for this counter. While a
 * change for this counter is already waiting, the tap goes straight to the batch too.
 */
export async function tapCounter({ api, outbox, nightId, kind, delta }: CounterTap): Promise<CounterTapResult> {
  const waiting = (await outbox.list()).some((item) => isQueuedCounterFor(item, nightId, kind));
  if (!waiting) {
    const result = await api.bumpCount(nightId, { kind, delta });
    if (result.ok) return { via: "live", ok: true, value: result.data[kind] };
    if (!(result.retryable || QUEUE_TAP_CODES.has(result.code))) return { via: "live", ok: false, code: result.code };
  }
  await outbox.enqueueCounter(nightId, kind, delta);
  return { via: "outbox" };
}

// ---------------------------------------------------------------------------
// Outbox
// ---------------------------------------------------------------------------

export interface CreateOutboxOptions {
  store: OutboxStore;
  send: OutboxSend;
  /** The signed-in user (from the server page's props). Other users' items are deleted. */
  ownerUserId: string;
  now?: () => number;
  /** Injected in tests. */
  newKey?: () => string;
}

/** Keep the item and stop: access is gone (the page clears everything), or the agreement is due. */
const HOLD_CODES: ReadonlySet<HulcUiCode> = new Set<HulcUiCode>([
  "not_authenticated",
  "forbidden",
  "agreement_required",
]);
/** Held for the volunteer agreement: must stay pending, including past the 24h expiry. */
const AGREEMENT_HOLD_CODES: ReadonlySet<HulcUiCode> = new Set<HulcUiCode>(["agreement_required"]);
/** Keep the item and stop, however many times: no signal, or 429. */
const RETRY_CODES: ReadonlySet<HulcUiCode> = new Set<HulcUiCode>(["offline", "network", "rate_limited"]);
/** Keep the item and stop, up to LIMITED_RETRY_ATTEMPTS attempts in total; then drop it. */
const LIMITED_CODES: ReadonlySet<HulcUiCode> = new Set<HulcUiCode>(["server_error", "busy"]);

type Verdict = "hold" | "retry" | "drop";

export function failureVerdict(result: { code: HulcUiCode; retryable: boolean }, attempts: number): Verdict {
  if (HOLD_CODES.has(result.code)) return "hold";
  if (RETRY_CODES.has(result.code)) return "retry";
  if (LIMITED_CODES.has(result.code) || result.retryable) return attempts >= LIMITED_RETRY_ATTEMPTS ? "drop" : "retry";
  return "drop";
}

function byAge(a: OutboxItem, b: OutboxItem): number {
  return a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

function isOpenBatch(item: OutboxItem): boolean {
  return item.kind === "counter" && !item.payload.idempotencyKey;
}

function droppedFrom(item: OutboxItem, code: HulcUiCode): DroppedItem {
  if (item.kind === "counter") {
    return { id: item.id, kind: item.kind, nightId: item.payload.nightId, code, counterKind: item.payload.kind, delta: item.payload.delta };
  }
  return { id: item.id, kind: item.kind, nightId: item.payload.nightId, code };
}

/** Every outbox made on this page, so clearHulcData can empty them (and their memory). */
const LIVE_OUTBOXES = new Set<Outbox>();

/** How many outboxes are open on this page (synchronous; sign-out uses it to decide). */
export function liveOutboxCount(): number {
  return LIVE_OUTBOXES.size;
}

/** Empties every outbox made on this page. Never throws. */
export async function clearAllOutboxes(): Promise<void> {
  await Promise.all(Array.from(LIVE_OUTBOXES, (outbox) => outbox.clear().catch(() => undefined)));
}

/**
 * One last send of every outbox made on this page (sign-out), for at most `timeoutMs`.
 * Resolves either way; never throws.
 */
export async function flushAllOutboxes(timeoutMs = 3000): Promise<void> {
  const all = Promise.all(Array.from(LIVE_OUTBOXES, (outbox) => outbox.flush().catch(() => undefined)));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  try {
    await Promise.race([all.then(() => undefined), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function createOutbox({ store, send, ownerUserId, now = () => Date.now(), newKey = newIdempotencyKey }: CreateOutboxOptions): Outbox {
  const listeners = new Set<OutboxListener>();
  let dropped: DroppedItem[] = [];
  // Store operations run one at a time so enqueue/seal/flush can't interleave.
  let chain: Promise<unknown> = Promise.resolve();
  let flushing: Promise<FlushResult> | null = null;

  function serial<T>(task: () => Promise<T>): Promise<T> {
    const next = chain.then(task, task);
    chain = next.catch(() => undefined);
    return next;
  }

  /** This user's items only. */
  async function mine(): Promise<OutboxItem[]> {
    return (await store.getAll()).filter((item) => item.ownerUserId === ownerUserId);
  }

  // First thing on the chain: anyone else's items (another user on this phone, or items from
  // before items had an owner) are deleted, never replayed.
  void serial(async () => {
    for (const item of await store.getAll()) {
      if (item.ownerUserId !== ownerUserId) await store.delete(item.id);
    }
  }).catch(() => undefined);

  async function countPending(): Promise<number> {
    return (await mine()).length;
  }

  async function notify(): Promise<void> {
    if (listeners.size === 0) return;
    const count = await serial(countPending);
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

  function remember(item: OutboxItem, code: HulcUiCode): void {
    dropped = [...dropped.filter((d) => d.id !== item.id), droppedFrom(item, code)];
  }

  /**
   * Seals every open counter batch: each gets its key(s) now, and keeps them on every retry.
   * A batch summing to 0 is dropped; one beyond ±1000 becomes several, each with its own key.
   */
  async function sealOpenBatches(): Promise<void> {
    for (const item of (await mine()).filter(isOpenBatch).sort(byAge)) {
      if (item.kind !== "counter") continue;
      const chunks = splitDelta(item.payload.delta);
      for (const [i, delta] of chunks.entries()) {
        const key = newKey();
        await store.put({
          ...item,
          id: sealedCounterItemId(item.payload.nightId, item.payload.kind, key),
          payload: { ...item.payload, delta, idempotencyKey: key },
          // Same place in the queue as the batch it came from.
          createdAt: item.createdAt + i / (chunks.length + 1),
          rev: 0,
        });
      }
      await store.delete(item.id);
    }
  }

  /** Drops this user's items older than OUTBOX_MAX_AGE_MS. Returns how many. */
  async function expireOld(): Promise<number> {
    let expired = 0;
    const cutoff = now() - OUTBOX_MAX_AGE_MS;
    for (const item of await mine()) {
      if (item.createdAt >= cutoff) continue;
      // A 403 agreement_required hold stays until the person accepts, even after 24 hours.
      if (item.lastErrorCode && AGREEMENT_HOLD_CODES.has(item.lastErrorCode)) continue;
      await store.delete(item.id);
      remember(item, "outbox_expired");
      expired++;
    }
    return expired;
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
    let stopped = false;
    let failed = await serial(expireOld);
    await serial(sealOpenBatches);
    if (failed > 0) await notify();
    // Open batches made after sealing wait for the next pass.
    const queue = (await serial(mine)).filter((item) => !isOpenBatch(item)).sort(byAge);
    for (const item of queue) {
      const result = await sendOne(item);
      if (result.ok) {
        await serial(async () => {
          if (await sameRevision(item)) await store.delete(item.id);
        });
        sent++;
        await notify();
        continue;
      }
      const attempts = item.attempts + 1;
      const verdict = failureVerdict(result, attempts);
      if (verdict !== "drop") {
        await serial(async () => {
          if (await sameRevision(item)) await store.put({ ...item, attempts, lastErrorCode: result.code });
        });
        stopped = true;
        break;
      }
      // Refused for good: delete it now (no copy of the guest is kept), remember only the code.
      const removed = await serial(async () => {
        if (!(await sameRevision(item))) return false;
        await store.delete(item.id);
        return true;
      });
      if (removed) {
        failed++;
        remember(item, result.code);
      }
      await notify();
    }
    const pending = await serial(countPending);
    return { sent, failed, pending, stopped };
  }

  async function nextCreatedAt(all: OutboxItem[]): Promise<number> {
    const latest = all.reduce((max, i) => Math.max(max, i.createdAt), -Infinity);
    return Math.max(now(), Math.floor(latest) + 1);
  }

  async function enqueueGuest(nightId: string, body: QueuedGuestBody): Promise<OutboxItem> {
    const id = body.idempotencyKey;
    const { item, changed } = await serial(async () => {
      const all = await store.getAll();
      const existing = all.find((i) => i.id === id);
      if (existing) return { item: existing, changed: false };
      const created: OutboxItem = {
        id,
        kind: "add_guest",
        payload: clone({ nightId, body }),
        ownerUserId,
        createdAt: await nextCreatedAt(all),
        rev: 0,
        attempts: 0,
      };
      await store.put(created);
      return { item: created, changed: true };
    });
    if (changed) await notify();
    return item;
  }

  async function enqueueCounter(nightId: string, kind: HulcCountKind, delta: number): Promise<OutboxItem | null> {
    const step = Math.trunc(delta);
    if (!Number.isFinite(step) || step === 0) return null;
    const id = counterItemId(nightId, kind);
    const item = await serial(async (): Promise<OutboxItem | null> => {
      const all = await store.getAll();
      const existing = all.find((i) => i.id === id && i.ownerUserId === ownerUserId);
      if (existing && existing.kind === "counter") {
        const sum = existing.payload.delta + step;
        if (sum === 0) {
          // The taps cancel out: nothing to send.
          await store.delete(id);
          return null;
        }
        const replaced: OutboxItem = { ...existing, payload: { ...existing.payload, delta: sum }, rev: existing.rev + 1 };
        await store.put(replaced);
        return replaced;
      }
      const created: OutboxItem = {
        id,
        kind: "counter",
        payload: { nightId, kind, delta: step },
        ownerUserId,
        createdAt: await nextCreatedAt(all),
        rev: 0,
        attempts: 0,
      };
      await store.put(created);
      return created;
    });
    await notify();
    return item;
  }

  const outbox: Outbox = {
    enqueueGuest,
    enqueueCounter,

    pendingCount: () => serial(countPending),

    async list() {
      const all = await serial(mine);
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

    async discard(id) {
      await serial(() => store.delete(id));
      await notify();
    },

    dropped: () => [...dropped],

    dismissDropped(id) {
      dropped = dropped.filter((d) => d.id !== id);
    },

    async clear() {
      dropped = [];
      await serial(() => store.clear());
      await notify();
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  LIVE_OUTBOXES.add(outbox);
  return outbox;
}
