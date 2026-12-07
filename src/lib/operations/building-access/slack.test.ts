import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/slack/client", () => ({ postMessage: vi.fn(async () => ({ ok: true })), updateMessage: vi.fn() }));

import * as slackClient from "@/lib/slack/client";
import { canSendAccessSlack, notifyAccessEvents, requestCard, OPS_ACCESS_APPROVE, OPS_ACCESS_DECLINE } from "./slack";
import { demoSeed } from "./demo";

describe("Slack gate: previews never post", () => {
  it("is off on preview, development, local and without a channel", () => {
    expect(canSendAccessSlack({ VERCEL_ENV: "preview", OPS_ACCESS_SLACK_CHANNEL: "C1" })).toBe(false);
    expect(canSendAccessSlack({ VERCEL_ENV: "development", OPS_ACCESS_SLACK_CHANNEL: "C1" })).toBe(false);
    expect(canSendAccessSlack({ OPS_ACCESS_SLACK_CHANNEL: "C1" })).toBe(false);
    expect(canSendAccessSlack({ VERCEL_ENV: "production" })).toBe(false);
    expect(canSendAccessSlack({ VERCEL_ENV: "production", OPS_ACCESS_SLACK_CHANNEL: "C1", PREVIEW_WRITES_DISABLED: "1" })).toBe(false);
    expect(canSendAccessSlack({ VERCEL_ENV: "production", OPS_ACCESS_SLACK_CHANNEL: "C1" })).toBe(true);
  });

  it("notify does nothing off production", async () => {
    const r = await notifyAccessEvents({}, [{ type: "request_created", memberId: "x" }], { VERCEL_ENV: "preview", OPS_ACCESS_SLACK_CHANNEL: "C1" });
    expect(r).toEqual({ sent: 0, skipped: "off" });
    expect(slackClient.postMessage).not.toHaveBeenCalled();
  });

  it("the request card carries Approve and Decline with the row id", () => {
    const s = demoSeed();
    const m = s.members.find((x) => x.status === "pending")!;
    const card = requestCard(m, s.groups.find((g) => g.id === m.groupId)!, { NEXT_PUBLIC_APP_URL: "https://hub.test" });
    const actions = (card.blocks[1] as { elements: { action_id: string; value?: string }[] }).elements;
    expect(actions.map((a) => a.action_id)).toEqual([OPS_ACCESS_APPROVE, OPS_ACCESS_DECLINE, "ops_access_open"]);
    expect(actions[0].value).toBe(m.id);
  });
});
