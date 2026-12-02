import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const live = vi.hoisted(() => ({
  liveRunDeps: vi.fn(() => ({ marker: "deps" })),
  liveSummaryDeps: vi.fn(() => ({ marker: "summary-deps" })),
}));
vi.mock("@/lib/missio/sunday-feedback/server/live", () => live);
const runs = vi.hoisted(() => ({
  runSundayFeedbackSend: vi.fn(async () => ({ status: "done", serviceDate: "2026-11-29", counts: { sent: 1 } })),
  runSundayFeedbackRemind: vi.fn(async () => ({ status: "done" })),
  runSundayFeedbackSummary: vi.fn(async () => ({ status: "error" })),
}));
vi.mock("@/lib/missio/sunday-feedback/server/run", () => runs);
const flags = vi.hoisted(() => ({ on: false, openOnly: false }));
vi.mock("@/lib/missio/sunday-feedback/flags", () => ({
  sundayFeedbackActive: () => flags.on,
  // The read side: WhatsApp+PCO active, or the open link alone.
  sundayFeedbackSummaryActive: () => flags.on || flags.openOnly,
}));

import { GET as send } from "./route";
import { GET as remind } from "../missio-sunday-feedback-remind/route";
import { GET as summary } from "../missio-sunday-feedback-summary/route";

const call = (handler: typeof send, auth?: string) =>
  handler(new Request("https://hub.test/api/cron/x", { headers: auth ? { authorization: auth } : {} }) as never);

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "s3cret");
  flags.on = false;
  flags.openOnly = false;
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllEnvs());

describe("Sunday feedback crons", () => {
  it.each([["send", send], ["remind", remind], ["summary", summary]] as const)("%s: missing or wrong secret → 401, nothing runs", async (_n, handler) => {
    for (const auth of [undefined, "Bearer nope", "s3cret", "Bearer S3CRET", "Basic s3cret"]) {
      expect((await call(handler, auth)).status).toBe(401);
    }
    vi.stubEnv("CRON_SECRET", "");
    expect((await call(handler, "Bearer ")).status).toBe(401);
    expect(live.liveRunDeps).not.toHaveBeenCalled();
  });

  it("flag off → { status: off } without building any client", async () => {
    for (const handler of [send, remind, summary]) {
      const res = await call(handler, "Bearer s3cret");
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: "off" });
    }
    expect(live.liveRunDeps).not.toHaveBeenCalled();
    expect(live.liveSummaryDeps).not.toHaveBeenCalled();
  });

  it("open link on alone → only the read-only summary step runs (store deps only); send and remind stay off", async () => {
    flags.openOnly = true;
    expect(await (await call(send, "Bearer s3cret")).json()).toEqual({ status: "off" });
    expect(await (await call(remind, "Bearer s3cret")).json()).toEqual({ status: "off" });
    expect(live.liveRunDeps).not.toHaveBeenCalled();
    expect(runs.runSundayFeedbackSend).not.toHaveBeenCalled();
    expect(runs.runSundayFeedbackRemind).not.toHaveBeenCalled();
    expect((await call(summary, "Bearer s3cret")).status).toBe(500); // the mocked summary run reports an error
    expect(runs.runSundayFeedbackSummary).toHaveBeenCalledWith({ marker: "summary-deps" });
    expect(live.liveSummaryDeps).toHaveBeenCalledTimes(1);
    expect(live.liveRunDeps).not.toHaveBeenCalled();
  });

  it("on → runs its own step only", async () => {
    flags.on = true;
    expect(await (await call(send, "Bearer s3cret")).json()).toMatchObject({ status: "done", counts: { sent: 1 } });
    expect(runs.runSundayFeedbackSend).toHaveBeenCalledTimes(1);
    expect(runs.runSundayFeedbackRemind).not.toHaveBeenCalled();
    await call(remind, "Bearer s3cret");
    expect(runs.runSundayFeedbackRemind).toHaveBeenCalledTimes(1);
    expect((await call(summary, "Bearer s3cret")).status).toBe(500);
  });
});
