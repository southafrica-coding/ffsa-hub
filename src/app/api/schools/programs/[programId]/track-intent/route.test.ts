import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  countsUnavailable: false,
  sent: 0,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/auth/check-schools-access", () => ({ userCanManageProgram: async () => true }));
vi.mock("@/lib/email/send-transactional", () => ({
  sendTransactional: async () => {
    state.sent++;
    return { ok: true };
  },
}));
vi.mock("@/lib/email/templates/ffx-track-intent", () => ({ ffxTrackIntentEmailHtml: () => "<p>hi</p>" }));
vi.mock("@/lib/schools/track-pipeline", () => ({
  loadTrackPipeline: async () => ({
    segments: [{ code: "FFX" }],
    people: [
      {
        applicationId: "a1",
        name: "Ann",
        email: "ann@x.com",
        status: "accepted",
        track: { kind: "unknown" },
        survey: { state: "not_sent", remindedAt: null },
      },
    ],
    countsUnavailable: state.countsUnavailable,
  }),
}));

import { GET, POST } from "./route";

const ctx = { params: Promise.resolve({ programId: "p1" }) };

beforeEach(() => {
  state.countsUnavailable = false;
  state.sent = 0;
});

describe("track-intent preview and send when people cannot be matched", () => {
  it("previews the list when matching works", async () => {
    const res = await GET(new Request("http://x/?mode=send"), ctx);
    expect(res.status).toBe(200);
    expect((await res.json()).count).toBe(1);
  });

  it("refuses to preview a list that could hold someone twice (503)", async () => {
    state.countsUnavailable = true;
    const res = await GET(new Request("http://x/?mode=send"), ctx);
    expect(res.status).toBe(503);
    expect((await res.json()).recipients).toBeUndefined();
  });

  it("refuses to send, and sends nothing, in that case (503)", async () => {
    state.countsUnavailable = true;
    const res = await POST(
      new Request("http://x/", { method: "POST", body: JSON.stringify({ mode: "send" }) }),
      ctx
    );
    expect(res.status).toBe(503);
    expect(state.sent).toBe(0);
  });
});
