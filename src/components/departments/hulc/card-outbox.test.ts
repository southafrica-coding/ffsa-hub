// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { HulcConnectAdultBody, HulcConnectBody } from "@/lib/hulc/contract";
import { CARD_RETRY_ATTEMPTS, cardFailureVerdict, cardTag, createCardOutbox, type CardOutboxItem } from "./card-outbox";
import { OUTBOX_MAX_AGE_MS, createMemoryOutboxStore, type SendResult } from "./outbox";

// Made-up tokens in the real shape: never real ones.
const TOKEN = "CardToken_0123456789-abcdefghijklmn";
const OTHER_TOKEN = "OtherCard_0123456789-abcdefghijklmn";

function adult(key: string, extra: Partial<HulcConnectAdultBody> = {}): HulcConnectAdultBody & { idempotencyKey: string } {
  return {
    token: TOKEN,
    turnstileToken: "turnstile-made-up",
    idempotencyKey: key,
    isAdult: true,
    firstName: "Lerato",
    whatsapp: "+27825550100",
    responses: ["need_prayer"],
    prayerNeed: "Example prayer need",
    consent: true,
    ...extra,
  };
}

function setup(replies: SendResult[] = [{ ok: true }]) {
  let t = 1_000_000;
  const store = createMemoryOutboxStore<CardOutboxItem>();
  const sent: HulcConnectBody[] = [];
  const send = vi.fn(async (body: HulcConnectBody) => {
    sent.push(body);
    return replies.length > 1 ? replies.shift()! : replies[0]!;
  });
  const outbox = createCardOutbox({ store, send, now: () => t, tag: async (token) => `tag:${token.slice(0, 5)}` });
  return { outbox, store, send, sent, tick: (ms: number) => (t += ms) };
}

describe("card outbox", () => {
  it("stores the card WITHOUT the link token, keyed by its idempotencyKey", async () => {
    const { outbox, store } = setup();
    expect(await outbox.enqueue(TOKEN, adult("key-0000000000000001"))).toBe(true);
    const [item] = await store.getAll();
    expect(item!.id).toBe("key-0000000000000001");
    expect(item!.body).not.toHaveProperty("token");
    expect(JSON.stringify(item)).not.toContain(TOKEN);
    expect(item!.body).toMatchObject({ idempotencyKey: "key-0000000000000001", turnstileToken: "turnstile-made-up" });
  });

  it("replays with the SAME key (every retry), puts the page's token back, and deletes on success", async () => {
    const { outbox, store, sent } = setup([{ ok: false, code: "network", retryable: true }, { ok: true }]);
    await outbox.enqueue(TOKEN, adult("key-0000000000000001"));
    const first = await outbox.runPass(TOKEN);
    expect(first).toMatchObject({ sent: [], stopped: true, pending: 1 });
    const second = await outbox.runPass(TOKEN);
    expect(second).toMatchObject({ sent: ["key-0000000000000001"], pending: 0 });
    expect(sent.map((b) => [b.idempotencyKey, b.token])).toEqual([
      ["key-0000000000000001", TOKEN],
      ["key-0000000000000001", TOKEN],
    ]);
    // Deleted: the prayer need and number are gone with it.
    expect(await store.getAll()).toEqual([]);
  });

  it("runPass drops terminal refusals (4xx other than 429) at once, without anyone looking", async () => {
    const { outbox, store } = setup([{ ok: false, code: "invalid_input", retryable: false }]);
    await outbox.enqueue(TOKEN, adult("key-0000000000000001"));
    const pass = await outbox.runPass(TOKEN);
    expect(pass.dropped).toEqual([{ id: "key-0000000000000001", code: "invalid_input" }]);
    expect(await store.getAll()).toEqual([]);
  });

  it("card_closed is terminal too; 429 is kept however many times", async () => {
    expect(cardFailureVerdict({ code: "card_closed", retryable: false }, 1)).toBe("drop");
    expect(cardFailureVerdict({ code: "rate_limited", retryable: true }, 99)).toBe("retry");
    expect(cardFailureVerdict({ code: "offline", retryable: true }, 99)).toBe("retry");
  });

  it("server_error is dropped after 3 attempts in total", async () => {
    const { outbox, store } = setup([{ ok: false, code: "server_error", retryable: true }]);
    await outbox.enqueue(TOKEN, adult("key-0000000000000001"));
    for (let i = 1; i < CARD_RETRY_ATTEMPTS; i++) {
      expect((await outbox.runPass(TOKEN)).stopped).toBe(true);
      expect(await store.getAll()).toHaveLength(1);
    }
    expect((await outbox.runPass(TOKEN)).dropped).toEqual([{ id: "key-0000000000000001", code: "server_error" }]);
    expect(await store.getAll()).toEqual([]);
  });

  it("runPass drops items older than 24 hours before sending (they are never sent)", async () => {
    const { outbox, store, send, tick } = setup();
    await outbox.enqueue(TOKEN, adult("key-0000000000000001"));
    tick(OUTBOX_MAX_AGE_MS + 1);
    const pass = await outbox.runPass(TOKEN);
    expect(pass.dropped).toEqual([{ id: "key-0000000000000001", code: "outbox_expired" }]);
    expect(send).not.toHaveBeenCalled();
    expect(await store.getAll()).toEqual([]);
  });

  it("on load, expired items for ANY link are purged; fresh ones stay", async () => {
    const { outbox, store, tick } = setup();
    await outbox.enqueue(OTHER_TOKEN, adult("key-0000000000000001", { token: OTHER_TOKEN }));
    tick(OUTBOX_MAX_AGE_MS + 1);
    await outbox.enqueue(TOKEN, adult("key-0000000000000002"));
    expect(await outbox.purgeExpired()).toBe(1);
    expect((await store.getAll()).map((i) => i.id)).toEqual(["key-0000000000000002"]);
  });

  it("a card is only replayed from its own link; another link's card waits untouched", async () => {
    const { outbox, store, send } = setup();
    await outbox.enqueue(OTHER_TOKEN, adult("key-0000000000000001", { token: OTHER_TOKEN }));
    const pass = await outbox.runPass(TOKEN);
    expect(pass).toMatchObject({ sent: [], dropped: [], pending: 0 });
    expect(send).not.toHaveBeenCalled();
    expect(await store.getAll()).toHaveLength(1);
    expect(await outbox.pendingFor(OTHER_TOKEN)).toBe(1);
  });

  it("the same key queued twice is one item", async () => {
    const { outbox, store } = setup();
    await outbox.enqueue(TOKEN, adult("key-0000000000000001"));
    await outbox.enqueue(TOKEN, adult("key-0000000000000001"));
    expect(await store.getAll()).toHaveLength(1);
  });

  it("no tag (no WebCrypto): nothing is queued", async () => {
    const store = createMemoryOutboxStore<CardOutboxItem>();
    const outbox = createCardOutbox({ store, send: async () => ({ ok: true }), tag: async () => null });
    expect(await outbox.enqueue(TOKEN, adult("key-0000000000000001"))).toBe(false);
    expect(await store.getAll()).toEqual([]);
  });

  it("cardTag is a one-way SHA-256 hex of the token, never the token", async () => {
    const tag = await cardTag(TOKEN);
    expect(tag).toMatch(/^[0-9a-f]{64}$/);
    expect(tag).not.toContain(TOKEN);
    expect(await cardTag(TOKEN)).toBe(tag);
    expect(await cardTag(OTHER_TOKEN)).not.toBe(tag);
  });
});
