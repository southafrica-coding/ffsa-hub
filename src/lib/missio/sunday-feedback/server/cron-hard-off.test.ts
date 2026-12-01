import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const live = vi.hoisted(() => ({ liveRunDeps: vi.fn(() => ({})) }));
vi.mock("./live", () => live);
const admin = vi.hoisted(() => ({ createAdminClient: vi.fn(() => ({})) }));
vi.mock("@/lib/supabase/admin", () => admin);
const fetchSpy = vi.hoisted(() => vi.fn());

import { MISSIO_SUNDAY_FEEDBACK_ENABLED, sundayFeedbackActive } from "../flags";
import { GET as send } from "@/app/api/cron/missio-sunday-feedback-send/route";
import { GET as remind } from "@/app/api/cron/missio-sunday-feedback-remind/route";
import { GET as summary } from "@/app/api/cron/missio-sunday-feedback-summary/route";

// Nothing here mocks the flags: this is the shipped state, with the crons in vercel.json.
describe("Sunday feedback crons as shipped (flags untouched, scheduled in vercel.json)", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    vi.stubGlobal("fetch", fetchSpy);
    vi.clearAllMocks();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("MISSIO_SUNDAY_FEEDBACK_ENABLED is false and nothing is active", () => {
    expect(MISSIO_SUNDAY_FEEDBACK_ENABLED).toBe(false);
    expect(sundayFeedbackActive()).toBe(false);
  });

  it.each([["send", send], ["remind", remind], ["summary", summary]] as const)(
    "%s: with the right secret it answers off, builds no client and makes no network call, at any hour of the schedule",
    async (_name, handler) => {
      vi.useFakeTimers();
      try {
        for (const iso of ["2026-11-30T06:00:00Z", "2026-11-30T16:00:00Z", "2026-12-01T06:00:00Z"]) {
          vi.setSystemTime(new Date(iso));
          const res = await handler(new Request("https://hub.test/api/cron/x", { headers: { authorization: "Bearer s3cret" } }) as never);
          expect(res.status).toBe(200);
          expect(await res.json()).toEqual({ status: "off" });
        }
      } finally {
        vi.useRealTimers();
      }
      expect(live.liveRunDeps).not.toHaveBeenCalled();
      expect(admin.createAdminClient).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    }
  );

  it.each([["send", send], ["remind", remind], ["summary", summary]] as const)("%s: without the secret it is 401", async (_name, handler) => {
    for (const headers of [{} as Record<string, string>, { authorization: "Bearer wrong" }]) {
      expect((await handler(new Request("https://hub.test/api/cron/x", { headers }) as never)).status).toBe(401);
    }
  });
});
