import { describe, expect, it, vi } from "vitest";
import { REMIND_PATH, parseRemindFailure, sendRemind } from "./remind-client";

function reply(status: number, body: unknown) {
  return vi.fn(async () => new Response(body === undefined ? "not json" : JSON.stringify(body), { status }));
}

const INPUT = { serviceDate: "2026-11-29", team: "worship" };

describe("sendRemind", () => {
  it("POSTs serviceDate and team as JSON to the remind path", async () => {
    const fetchImpl = reply(200, {
      team: "worship",
      remindedAt: "2026-11-30T12:05:00.000Z",
      nextAllowedAt: "2026-11-30T18:05:00.000Z",
      channels: ["email", "notification"],
    });
    const result = await sendRemind(INPUT, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(REMIND_PATH);
    expect(url).toBe("/api/missio/sunday-feedback/remind");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual(INPUT);
    expect(result).toEqual({
      ok: true,
      team: "worship",
      remindedAt: "2026-11-30T12:05:00.000Z",
      nextAllowedAt: "2026-11-30T18:05:00.000Z",
      channels: ["email", "notification"],
      skipped: [],
    });
  });

  it("keeps only email/notification, drops the whatsapp skip, and keeps other skip reasons", async () => {
    const odd = await sendRemind(
      INPUT,
      reply(200, {
        team: "worship",
        remindedAt: "2026-11-30T12:05:00Z",
        channels: ["sms", "whatsapp", "notification"],
        skipped: [
          { channel: "whatsapp", reason: "template_not_suitable" },
          { channel: "email", reason: "no_email" },
          { channel: "email", reason: "something new" },
        ],
      }),
    );
    expect(odd.ok && odd.channels).toEqual(["notification"]);
    expect(odd.ok && odd.skipped).toEqual(["no_email"]);
    expect(odd.ok && odd.nextAllowedAt).toBeNull();
    expect(await sendRemind(INPUT, reply(200, { ok: true }))).toEqual({ ok: false, code: "server_error", nextAllowedAt: null });
    expect(await sendRemind(INPUT, reply(200, undefined))).toEqual({ ok: false, code: "server_error", nextAllowedAt: null });
  });

  it.each([
    [401, "unauthenticated"],
    [403, "forbidden"],
    [400, "invalid_request"],
    [404, "not_enabled"],
    [404, "no_lead"],
    [409, "already_submitted"],
    [503, "channel_unavailable"],
    [500, "server_error"],
  ])("maps %i {error:%s} to its code", async (status, code) => {
    expect(await sendRemind(INPUT, reply(status, { error: code }))).toEqual({ ok: false, code, nextAllowedAt: null });
  });

  it("reads nextAllowedAt on a 429 cooldown, and ignores a bad one", async () => {
    expect(await sendRemind(INPUT, reply(429, { error: "cooldown", nextAllowedAt: "2026-11-30T18:05:00.000Z" }))).toEqual({
      ok: false,
      code: "cooldown",
      nextAllowedAt: "2026-11-30T18:05:00.000Z",
    });
    expect(await sendRemind(INPUT, reply(429, { error: "cooldown", nextAllowedAt: "soon" }))).toEqual({
      ok: false,
      code: "cooldown",
      nextAllowedAt: null,
    });
  });

  it("treats a 404 or 405 without a known code as a route that isn't deployed", async () => {
    for (const status of [404, 405]) {
      expect(await sendRemind(INPUT, reply(status, undefined))).toEqual({ ok: false, code: "not_deployed", nextAllowedAt: null });
      expect(await sendRemind(INPUT, reply(status, { error: "Not Found" }))).toEqual({ ok: false, code: "not_deployed", nextAllowedAt: null });
    }
  });

  it("never passes server text on: unknown codes fall back to the status", async () => {
    const result = parseRemindFailure(500, { error: "relation \"x\" does not exist", message: "boom" });
    expect(result).toEqual({ ok: false, code: "server_error", nextAllowedAt: null });
    expect(parseRemindFailure(503, { error: "Twilio said no" }).code).toBe("channel_unavailable");
    expect(parseRemindFailure(418, null).code).toBe("server_error");
    expect(JSON.stringify(result)).not.toContain("relation");
  });

  it("does not accept no_pending_invites (dropped from the contract)", () => {
    expect(parseRemindFailure(404, { error: "no_pending_invites" }).code).toBe("not_deployed");
  });

  it("returns network when fetch throws", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await sendRemind(INPUT, fetchImpl)).toEqual({ ok: false, code: "network", nextAllowedAt: null });
  });
});
