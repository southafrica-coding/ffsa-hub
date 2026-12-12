/**
 * The public connect card's offline queue.
 *
 * Why it can exist: a replay of an idempotencyKey the server already saved answers 201 even
 * with a spent Turnstile token (contract: HulcConnectAdultBody), so a card whose reply was lost
 * is safe to send again with the SAME key. A card that never reached the server is sent with
 * the Turnstile token it was queued with; if that has gone stale the server refuses it (400)
 * and it is dropped like any other refusal.
 *
 * What an item holds, and nothing else:
 *   - id: the card's idempotencyKey (one per submit, made by connect-flow);
 *   - tag: a SHA-256 of the card link's token, so a card is only ever replayed from the same
 *     card link. The TOKEN ITSELF IS NEVER STORED: the page passes it in at send time from
 *     its URL, and items for another link wait (and expire) untouched;
 *   - body: the card's body WITHOUT `token` (turnstileToken and idempotencyKey included);
 *   - createdAt, attempts.
 * Items are not tied to a user (the card is public).
 *
 * An item is DELETED, inside the queue's own pass (nothing waits for the page to look):
 *   - on success (201, also a replay answer);
 *   - on any refusal for good: 4xx other than 429, and server_error / busy after
 *     CARD_RETRY_ATTEMPTS attempts in total;
 *   - when it is more than 24 hours old (also purged on load, for every link).
 * The prayer need and the number exist only while an item is pending; deleting the item wipes
 * them. What the pass reports is ids and codes only.
 */
import type { HulcConnectBody } from "@/lib/hulc/contract";
import { HULC_CARD_OUTBOX_DB, OUTBOX_MAX_AGE_MS, createIdbOutboxStore, type OutboxStore, type SendResult } from "./outbox";
import type { HulcUiCode } from "./errors";

/** The card body as queued: no token, always a key. */
export type QueuedCardBody = Omit<HulcConnectBody, "token"> & { idempotencyKey: string };

export interface CardOutboxItem {
  /** The card's idempotencyKey. */
  id: string;
  /** SHA-256 (hex) of the card link's token. Never the token. */
  tag: string;
  body: QueuedCardBody;
  createdAt: number;
  attempts: number;
}

/** Sends one card. The page puts the token back in; the queue never sees it stored. */
export type CardSend = (body: HulcConnectBody) => Promise<SendResult>;

export interface CardPassResult {
  /** Ids (idempotency keys) sent and deleted in this pass. */
  sent: string[];
  /** Ids refused for good (or expired) and deleted in this pass, with the code. */
  dropped: Array<{ id: string; code: HulcUiCode }>;
  /** Still waiting for this link. */
  pending: number;
  /** Stopped early on a retryable failure. */
  stopped: boolean;
}

export interface CardOutbox {
  /** Queues a card that couldn't be sent. False if the phone can't make the link's tag (nothing is queued). */
  enqueue(token: string, body: HulcConnectBody & { idempotencyKey: string }): Promise<boolean>;
  /** Deletes every item older than 24 hours, whatever link it is for. Returns how many. */
  purgeExpired(): Promise<number>;
  /** One pass for this link: expire, then send oldest first with the SAME key. */
  runPass(token: string): Promise<CardPassResult>;
  pendingFor(token: string): Promise<number>;
}

/** server_error / busy: attempts in total before the card is dropped. */
export const CARD_RETRY_ATTEMPTS = 3;

/** Keep and stop, however many times: no signal, or 429. */
const RETRY_CODES: ReadonlySet<HulcUiCode> = new Set<HulcUiCode>(["offline", "network", "rate_limited"]);
/** Keep and stop up to CARD_RETRY_ATTEMPTS attempts; then drop. */
const LIMITED_CODES: ReadonlySet<HulcUiCode> = new Set<HulcUiCode>(["server_error", "busy"]);

export function cardFailureVerdict(result: { code: HulcUiCode; retryable: boolean }, attempts: number): "retry" | "drop" {
  if (RETRY_CODES.has(result.code)) return "retry";
  if (LIMITED_CODES.has(result.code) || result.retryable) return attempts >= CARD_RETRY_ATTEMPTS ? "drop" : "retry";
  return "drop";
}

/** SHA-256 hex of the link token, or null where the browser has no WebCrypto (then nothing is queued). */
export async function cardTag(token: string): Promise<string | null> {
  try {
    const subtle = (globalThis as { crypto?: Crypto }).crypto?.subtle;
    if (!subtle) return null;
    const digest = await subtle.digest("SHA-256", new TextEncoder().encode(`hulc-card:${token}`));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

/** Strips the token, whatever else the caller passed. */
function withoutToken(body: HulcConnectBody & { idempotencyKey: string }): QueuedCardBody {
  const copy = { ...body } as Partial<HulcConnectBody> & { idempotencyKey: string };
  delete copy.token;
  return copy as QueuedCardBody;
}

export interface CreateCardOutboxOptions {
  send: CardSend;
  store?: OutboxStore<CardOutboxItem>;
  now?: () => number;
  /** Injected in tests. */
  tag?: (token: string) => Promise<string | null>;
}

export function createCardOutbox({
  send,
  store = createIdbOutboxStore<CardOutboxItem>(HULC_CARD_OUTBOX_DB),
  now = () => Date.now(),
  tag = cardTag,
}: CreateCardOutboxOptions): CardOutbox {
  let chain: Promise<unknown> = Promise.resolve();
  let running: Promise<CardPassResult> | null = null;

  function serial<T>(task: () => Promise<T>): Promise<T> {
    const next = chain.then(task, task);
    chain = next.catch(() => undefined);
    return next;
  }

  async function expire(): Promise<Array<{ id: string; tag: string }>> {
    const cutoff = now() - OUTBOX_MAX_AGE_MS;
    const gone: Array<{ id: string; tag: string }> = [];
    for (const item of await store.getAll()) {
      if (item.createdAt >= cutoff) continue;
      await store.delete(item.id);
      gone.push({ id: item.id, tag: item.tag });
    }
    return gone;
  }

  async function mineFor(linkTag: string): Promise<CardOutboxItem[]> {
    return (await store.getAll())
      .filter((item) => item.tag === linkTag)
      .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  }

  async function pass(token: string): Promise<CardPassResult> {
    const result: CardPassResult = { sent: [], dropped: [], pending: 0, stopped: false };
    const expired = await serial(expire);
    const linkTag = await tag(token);
    if (!linkTag) return result;
    // Report only this link's expired items to the page (others belong to another card).
    for (const e of expired) if (e.tag === linkTag) result.dropped.push({ id: e.id, code: "outbox_expired" });
    for (const item of await serial(() => mineFor(linkTag))) {
      let outcome: SendResult;
      try {
        outcome = await send({ ...item.body, token } as HulcConnectBody);
      } catch {
        outcome = { ok: false, code: "network", retryable: true };
      }
      if (outcome.ok) {
        await serial(() => store.delete(item.id));
        result.sent.push(item.id);
        continue;
      }
      const attempts = item.attempts + 1;
      if (cardFailureVerdict(outcome, attempts) === "retry") {
        await serial(() => store.put({ ...item, attempts }));
        result.stopped = true;
        break;
      }
      await serial(() => store.delete(item.id));
      result.dropped.push({ id: item.id, code: outcome.code });
    }
    result.pending = (await serial(() => mineFor(linkTag))).length;
    return result;
  }

  return {
    async enqueue(token, body) {
      const linkTag = await tag(token);
      if (!linkTag) return false;
      const item: CardOutboxItem = { id: body.idempotencyKey, tag: linkTag, body: withoutToken(body), createdAt: now(), attempts: 0 };
      await serial(async () => {
        const existing = (await store.getAll()).find((i) => i.id === item.id);
        if (!existing) await store.put(item);
      });
      return true;
    },

    purgeExpired: () => serial(expire).then((gone) => gone.length),

    runPass(token) {
      if (!running) {
        running = pass(token).finally(() => {
          running = null;
        });
      }
      return running;
    },

    async pendingFor(token) {
      const linkTag = await tag(token);
      return linkTag ? (await serial(() => mineFor(linkTag))).length : 0;
    },
  };
}
