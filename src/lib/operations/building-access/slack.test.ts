import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/slack/client", () => ({ postMessage: vi.fn(async () => ({ ok: true })), updateMessage: vi.fn() }));

import * as slackClient from "@/lib/slack/client";
import {
  canHandleAccessInteraction,
  canSendAccessSlack,
  decideFromSlack,
  handleAccessInteraction,
  notifyAccessEvents,
  requestCard,
  OPS_ACCESS_APPROVE,
  OPS_ACCESS_DECLINE,
} from "./slack";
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

  it("a school-leader self request says so on the card, and is still decided by an admin", () => {
    const s = demoSeed();
    const m = s.members.find((x) => x.requestType === "school_leader_self")!;
    const card = requestCard(m, s.groups.find((g) => g.id === m.groupId)!, { NEXT_PUBLIC_APP_URL: "https://hub.test" });
    expect(JSON.stringify(card)).toMatch(/asked for themselves/);
    expect((card.blocks[1] as { elements: { action_id: string }[] }).elements.map((a) => a.action_id)).toContain(OPS_ACCESS_APPROVE);
  });
});

// A tiny fake of the service-role client: records every call, returns one row.
function fakeAdmin(row: Record<string, unknown> | null) {
  const calls: { op: string; args: unknown[] }[] = [];
  const builder = () => {
    let isUpdate = false;
    const result = () => ({ data: row ? (isUpdate ? [row] : row) : null, error: null });
    const b: Record<string, unknown> = {};
    for (const op of ["select", "eq", "is", "update"]) {
      b[op] = (...args: unknown[]) => {
        if (op === "update") isUpdate = true;
        calls.push({ op, args });
        return b;
      };
    }
    b.maybeSingle = async () => result();
    b.then = (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
    return b;
  };
  return {
    calls,
    from: (t: string) => {
      calls.push({ op: "from", args: [t] });
      return builder();
    },
  };
}

describe("S3: Slack Approve / Decline", () => {
  it("acts only on production (never a preview)", () => {
    expect(canHandleAccessInteraction({ VERCEL_ENV: "production" })).toBe(true);
    expect(canHandleAccessInteraction({ VERCEL_ENV: "preview" })).toBe(false);
    expect(canHandleAccessInteraction({})).toBe(false);
    expect(canHandleAccessInteraction({ VERCEL_ENV: "production", PREVIEW_WRITES_DISABLED: "1" })).toBe(false);
  });

  it("off production a click touches nothing: no DB, no message edit", async () => {
    const admin = fakeAdmin({ id: "m1" });
    const res = await handleAccessInteraction(admin, { type: "block_actions", user: { id: "U1" }, actions: [{ action_id: OPS_ACCESS_APPROVE, value: "m1" }] }, { VERCEL_ENV: "preview" });
    expect(res.status).toBe(200);
    expect(admin.calls).toHaveLength(0);
    expect(slackClient.updateMessage).not.toHaveBeenCalled();
  });

  it("refuses the person or the sponsor deciding, in app code, before any write", async () => {
    const row = { id: "m1", user_id: "u-person", sponsor_id: "u-sponsor", status: "pending", full_name: "Fake", group_id: "g" };
    for (const who of ["u-person", "u-sponsor"]) {
      const admin = fakeAdmin(row);
      const r = await decideFromSlack(admin, { id: who, name: "X" }, "m1", "approved");
      expect(r.ok).toBe(false);
      expect(admin.calls.some((c) => c.op === "update")).toBe(false);
    }
    const admin = fakeAdmin(row);
    const ok = await decideFromSlack(admin, { id: "u-other-admin", name: "Other" }, "m1", "approved");
    expect(ok.ok).toBe(true);
    // Compare-and-set on status, person and sponsor.
    const eqs = admin.calls.filter((c) => c.op === "eq").map((c) => c.args[0]);
    expect(eqs).toEqual(expect.arrayContaining(["status", "user_id", "sponsor_id"]));
  });
});
