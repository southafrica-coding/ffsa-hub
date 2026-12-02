import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const live = vi.hoisted(() => ({ liveRunDeps: vi.fn(() => ({})), liveSummaryDeps: vi.fn(() => ({})) }));
vi.mock("./live", () => live);
const admin = vi.hoisted(() => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/supabase/admin", () => admin);
const fetchSpy = vi.hoisted(() => vi.fn());

import { isMissioSundayFeedbackEnabled, sundayFeedbackActive } from "../flags";
import { GET as send } from "@/app/api/cron/missio-sunday-feedback-send/route";
import { GET as remind } from "@/app/api/cron/missio-sunday-feedback-remind/route";
import { GET as summary } from "@/app/api/cron/missio-sunday-feedback-summary/route";

const handlers = [["send", send, "2026-11-30T06:00:00Z"], ["remind", remind, "2026-11-30T16:00:00Z"], ["summary", summary, "2026-12-01T06:00:00Z"]] as const;
const OFF_VALUES = [undefined, "1", "TRUE", " true", "false"] as const;

function call(handler: typeof send, iso: string) {
  vi.setSystemTime(new Date(iso));
  return handler(new Request("https://hub.test/api/cron/x", { headers: { authorization: "Bearer s3cret" } }) as never);
}

function bothOn() {
  vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_ENABLED", "true");
  vi.stubEnv("PCO_SUNDAYS_ENABLED", "true");
}

/** The flags are not mocked: this is the shipped check, with the crons in vercel.json. */
describe("Sunday feedback crons (env gate, scheduled in vercel.json)", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    delete process.env.MISSIO_SUNDAY_FEEDBACK_ENABLED;
    delete process.env.PCO_SUNDAYS_ENABLED;
    delete process.env.PCO_APP_ID;
    delete process.env.PCO_SECRET;
    delete process.env.VERCEL_ENV;
    delete process.env.PREVIEW_WRITES_DISABLED;
    vi.stubGlobal("fetch", fetchSpy);
    live.liveRunDeps.mockImplementation(() => ({}));
    live.liveSummaryDeps.mockImplementation(() => ({}));
    delete process.env.MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED;
    vi.clearAllMocks();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("ships off when the env is unset", () => {
    expect(isMissioSundayFeedbackEnabled()).toBe(false);
    expect(sundayFeedbackActive()).toBe(false);
  });

  it.each(OFF_VALUES)("%s: every cron answers off, builds no client and makes no network call, at any hour of the schedule", async (value) => {
    if (value !== undefined) {
      vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_ENABLED", value);
      vi.stubEnv("PCO_SUNDAYS_ENABLED", "true"); // even with PCO on, a non-exact feedback value stays off
    }
    vi.useFakeTimers();
    for (const [name, handler, iso] of handlers) {
      const res = await call(handler, iso);
      expect(res.status, `${name} at ${iso} value=${String(value)}`).toBe(200);
      expect(await res.json()).toEqual({ status: "off" });
    }
    expect(live.liveRunDeps).not.toHaveBeenCalled();
    expect(admin.createAdminClient).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("feedback env 'true' alone (PCO Sundays unset) is still off", async () => {
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_ENABLED", "true");
    vi.useFakeTimers();
    for (const [, handler, iso] of handlers) {
      expect(await (await call(handler, iso)).json()).toEqual({ status: "off" });
    }
    expect(live.liveRunDeps).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("open link 'true' alone: send and remind answer off; the summary builds store-only deps (no WhatsApp sender, no PCO) and sends nothing", async () => {
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED", "true");
    live.liveSummaryDeps.mockImplementation(() => ({
      env: process.env,
      store: {
        missioOrgId: async () => "org-missio",
        listInvites: async () => [],
        listFeedback: async () => [],
        listOpenLinkFeedback: async () => [
          { id: "o1", org_id: "org-missio", service_date: "2026-11-29", team_kind: "worship", submitter_name: "Sam", rating: 5, team_answers: {}, submitted_at: "2026-11-30T08:00:00.000Z" },
        ],
      },
    }));
    vi.useFakeTimers();
    expect(await (await call(send, "2026-11-30T06:00:00Z")).json()).toEqual({ status: "off" });
    expect(await (await call(remind, "2026-11-30T16:00:00Z")).json()).toEqual({ status: "off" });
    expect(live.liveRunDeps).not.toHaveBeenCalled();
    const res = await call(summary, "2026-12-01T06:00:00Z");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "done",
      serviceDate: "2026-11-29",
      counts: { teams: 0, invited: 0, submitted: 0, missing: 0, openLinkEntries: 1 },
    });
    expect(live.liveSummaryDeps).toHaveBeenCalledTimes(1);
    expect(live.liveRunDeps).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each(["1", "TRUE", " true", "false"])("open link %j is not on: every cron answers off", async (value) => {
    vi.stubEnv("MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED", value);
    vi.useFakeTimers();
    for (const [, handler, iso] of handlers) expect(await (await call(handler, iso)).json()).toEqual({ status: "off" });
    expect(live.liveRunDeps).not.toHaveBeenCalled();
    expect(live.liveSummaryDeps).not.toHaveBeenCalled();
  });

  it.each(handlers)("%s: both envs 'true' but PCO creds missing → not_configured (send/remind) or runs without sending (summary); no WhatsApp call", async (name, handler, iso) => {
    bothOn();
    const summaryStore = {
      missioOrgId: async () => null,
      listInvites: async () => [],
      listFeedback: async () => [],
      listOpenLinkFeedback: async () => [],
    };
    live.liveSummaryDeps.mockImplementation(() => ({ env: process.env, store: summaryStore }));
    live.liveRunDeps.mockImplementation(() => ({
      env: process.env,
      store: summaryStore,
      sender: { prepare: async () => ({ ok: false, reason: "not_configured" }) },
      loadConfig: async () => null,
    }));
    vi.useFakeTimers();
    const res = await call(handler, iso);
    expect(res.status).toBe(200);
    const body = await res.json();
    if (name === "summary") {
      // Summary does not call Planning Center or WhatsApp; missing creds are not a send.
      expect(body.status).toBe("no_org");
    } else {
      expect(body).toMatchObject({ status: "not_configured", serviceDate: "2026-11-29" });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    ["send", send, "2026-11-30T06:00:00Z"],
    ["remind", remind, "2026-11-30T16:00:00Z"],
  ] as const)("%s: both envs 'true' and PCO creds set, but the WA template is missing → template_unavailable, no send", async (_name, handler, iso) => {
    bothOn();
    vi.stubEnv("PCO_APP_ID", "app");
    vi.stubEnv("PCO_SECRET", "secret");
    const sendFn = vi.fn();
    live.liveRunDeps.mockImplementation(() => ({
      env: process.env,
      sender: {
        prepare: async () => ({ ok: false, reason: "template_unavailable" }),
        send: sendFn,
      },
      store: {},
      loadConfig: async () => null,
    }));
    vi.useFakeTimers();
    const res = await call(handler, iso);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "template_unavailable", serviceDate: "2026-11-29" });
    expect(sendFn).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each(handlers)("%s: without the secret it is 401, even when the flags are on", async (_name, handler) => {
    bothOn();
    for (const headers of [{} as Record<string, string>, { authorization: "Bearer wrong" }]) {
      expect((await handler(new Request("https://hub.test/api/cron/x", { headers }) as never)).status).toBe(401);
    }
    expect(live.liveRunDeps).not.toHaveBeenCalled();
  });
});
