import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { runBotJobs } from "../whatsapp/bot/schedule";
import type { BotDeps } from "../whatsapp/bot/engine";
import { memoryStore } from "../whatsapp/testing/memory-store";
import { inboundPayload, TEST_PHONE_NUMBER_ID } from "../whatsapp/testing/payloads";
import { handleWebhook, type WebhookPayload } from "../whatsapp/webhook";
import type { NotifyDeps } from "./deps";

function buttonTap(wamid: string, text: string, contextId: string): WebhookPayload {
  const payload = inboundPayload({ wamid, type: "button" });
  const message = (payload.entry as Array<{ changes: Array<{ value: { messages: Array<Record<string, unknown>> } }> }>)[0].changes[0].value
    .messages[0];
  message.button = { text, payload: text };
  message.context = { from: "27000000000", id: contextId };
  return payload;
}

describe("webhook → job", () => {
  it("a template quick-reply tap carries the wamid it answers", async () => {
    const store = memoryStore();
    const out = await handleWebhook(buttonTap("wamid.TAP1", "Accept", "wamid.REQ1"), store, { phoneNumberId: TEST_PHONE_NUMBER_ID });
    expect(out.jobs[0]).toMatchObject({ text: "Accept", contextWamid: "wamid.REQ1" });
  });
  it("an ordinary text has no contextWamid key at all", async () => {
    const store = memoryStore();
    const out = await handleWebhook(inboundPayload({ wamid: "wamid.T1", text: "Hi" }), store, { phoneNumberId: TEST_PHONE_NUMBER_ID });
    expect("contextWamid" in out.jobs[0]).toBe(false);
  });
});

describe("runBotJobs → scheduling reply first", () => {
  async function jobs() {
    const store = memoryStore();
    return (await handleWebhook(inboundPayload({ wamid: "wamid.T2", text: "Hi" }), store, { phoneNumberId: TEST_PHONE_NUMBER_ID })).jobs;
  }
  // Any touch of the menu's store means the menu ran.
  const botDeps = () => {
    const claimTurn = vi.fn();
    const store = new Proxy({}, { get: () => async () => { claimTurn(); return null; } });
    return { claimTurn, deps: { store, config: { accessToken: "t", phoneNumberId: "1", wabaId: "2" } } as unknown as BotDeps };
  };

  it("a handled reply keeps the menu out", async () => {
    const { claimTurn, deps } = botDeps();
    const handle = vi.fn(async () => true);
    await runBotJobs(await jobs(), deps, { deps: {} as NotifyDeps, handle });
    expect(handle).toHaveBeenCalledTimes(1);
    expect(claimTurn).not.toHaveBeenCalled();
  });
  it("not ours, or the hook off: the menu runs as before", async () => {
    for (const hook of [{ deps: {} as NotifyDeps, handle: vi.fn(async () => false) }, null]) {
      const { claimTurn, deps } = botDeps();
      await runBotJobs(await jobs(), deps, hook);
      expect(claimTurn).toHaveBeenCalled();
    }
  });
});
