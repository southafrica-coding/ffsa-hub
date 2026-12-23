import { describe, expect, it, vi } from "vitest";
import { createDeskDb } from "./testing-desk-db";
import { buildTechNeedsMessage, escapeSlack, notifyBookingTechNeeds, resolveTechNeedsChannel, sendTechNeedsAlert } from "./tech-needs-alert";

const env = { SLACK_BOT_TOKEN: "xoxb-test" } as unknown as NodeJS.ProcessEnv;
const withChannel = { DEPARTMENT_TECH_NEEDS_SLACK_CHANNEL_ID: "C" } as unknown as NodeJS.ProcessEnv;
const needs = { items: [] as string[], notes: null };

describe("tech needs Slack alert", () => {
  it("escapes Slack mrkdwn characters", () => {
    expect(escapeSlack("a & <b>")).toBe("a &amp; &lt;b&gt;");
  });

  it("builds a readable message", () => {
    const text = buildTechNeedsMessage(
      { source: "space_booking", id: "b", title: "Youth & night", where: "Hall", when: "Fri 18:00", techNeeds: { items: ["sound"], notes: null }, path: "/bookings" },
      { NEXT_PUBLIC_APP_URL: "https://hub.example/" } as unknown as NodeJS.ProcessEnv
    );
    expect(text).toContain("A space booking needs Tech/Production help");
    expect(text).toContain("Youth &amp; night");
    expect(text).toContain("<https://hub.example/bookings|Open in the Hub>");
  });

  it("prefers the env channel, then the Production team channel", async () => {
    const db = createDeskDb({ l10_teams: [{ id: "t", slug: "production", is_active: true, slack_channel_id: "C_PROD" }] });
    expect(await resolveTechNeedsChannel(db.client(null), withChannel)).toBe("C");
    expect(await resolveTechNeedsChannel(db.client(null), {} as NodeJS.ProcessEnv)).toBe("C_PROD");
    db.tables.l10_teams = [];
    expect(await resolveTechNeedsChannel(db.client(null), {} as NodeJS.ProcessEnv)).toBeNull();
  });

  it("skips without tech needs, token or channel", async () => {
    const post = vi.fn();
    expect(await sendTechNeedsAlert({ source: "department_request", id: "1", title: "x", techNeeds: null }, { env, post })).toEqual({ outcome: "skipped", reason: "no_tech_needs" });
    expect(await sendTechNeedsAlert({ source: "department_request", id: "1", title: "x", techNeeds: needs }, { env: {} as NodeJS.ProcessEnv })).toEqual({ outcome: "skipped", reason: "no_token" });
    expect(await sendTechNeedsAlert({ source: "department_request", id: "1", title: "x", techNeeds: needs }, { env, post })).toEqual({ outcome: "skipped", reason: "no_channel" });
    expect(post).not.toHaveBeenCalled();
  });

  it("reports Slack errors without throwing", async () => {
    const log = vi.fn();
    const input = { source: "department_request" as const, id: "1", title: "x", techNeeds: needs };
    expect(await sendTechNeedsAlert(input, { env: withChannel, post: async () => ({ ok: false, error: "not_in_channel" }), log })).toEqual({ outcome: "failed", error: "not_in_channel" });
    expect(await sendTechNeedsAlert(input, { env: withChannel, post: async () => { throw new Error("boom"); }, log })).toEqual({ outcome: "failed", error: "boom" });
  });

  it("booking hook sends when the booking has tech needs and never throws", async () => {
    const post = vi.fn(async () => ({ ok: true }));
    expect(await notifyBookingTechNeeds({ id: "b1", title: "Wedding", techNeeds: ["sound"], venueName: "Chapel" }, { env: withChannel, post })).toEqual({ outcome: "sent", channel: "C" });
    expect(post).toHaveBeenCalledTimes(1);
    expect(await notifyBookingTechNeeds({ id: "b2", title: "Meeting", techNeeds: null }, { env: withChannel, post })).toEqual({ outcome: "skipped", reason: "no_tech_needs" });
    const log = vi.fn();
    expect((await notifyBookingTechNeeds({ id: "b3", title: "X", techNeeds: true }, { env: withChannel, post: async () => { throw new Error("down"); }, log })).outcome).toBe("failed");
  });
});
