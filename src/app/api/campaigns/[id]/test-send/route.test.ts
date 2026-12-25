import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  sent: 0,
  campaign: null as {
    subject: string;
    name: string;
    preview_text: string | null;
    sending_identity_id: string;
    sending_identities: { from_email: string; from_name: string; reply_to: string | null };
    body_source: unknown;
  } | null,
}));

vi.mock("server-only", () => ({}));
const chain = () => {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "ilike", "eq", "limit"]) q[m] = () => q;
  q.maybeSingle = async () => ({ data: null });
  return q;
};
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: () => chain() }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({}),
}));
vi.mock("@/lib/api-auth", () => ({
  getAuthedUser: async () => ({ id: "u1", email: "ada@example.com" }),
  canManageComms: async () => true,
  COMMS_SEND_PERMS: [],
}));
vi.mock("@/services/campaigns", () => ({
  getCampaignById: async () => ({ data: state.campaign, error: null }),
}));
vi.mock("@/services/brand", async (orig) => ({ ...(await orig<typeof import("@/services/brand")>()),
  getEffectiveBrand: async () => ({}),
}));
vi.mock("@/lib/email/resend-send", () => ({
  sendViaResend: async () => {
    state.sent += 1;
    return { messageId: "m-1", error: null };
  },
}));
vi.mock("@/lib/email/ledger", () => ({
  recordEmail: async () => "ledger-1",
  markSent: async () => {},
  markFailed: async () => {},
}));

import { POST } from "./route";

const plain = (signature: { name: string; role: string }) => ({
  subject: "Hello",
  name: "Note",
  preview_text: null,
  sending_identity_id: "id-1",
  sending_identities: { from_email: "news@ffsahub.com", from_name: "FFSA", reply_to: null },
  body_source: {
    version: 1,
    blocks: [{ id: "t", type: "text", text: "Hi" }],
    design: { layout: "plain", signature },
  },
});

beforeEach(() => {
  state.sent = 0;
  state.campaign = plain({ name: "Your name", role: "" });
});

describe("POST /api/campaigns/[id]/test-send placeholder signature", () => {
  it("refuses Your name / Your role and does not send", async () => {
    const res = await POST(
      new Request("https://www.ffsahub.com/api/campaigns/cmp-1/test-send", {
        method: "POST",
        body: JSON.stringify({ to: "jackery.kilman@gmail.com" }),
      }),
      { params: Promise.resolve({ id: "cmp-1" }) }
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Your name/);
    expect(state.sent).toBe(0);
  });

  it("treats the placeholder case-insensitively", async () => {
    state.campaign = plain({ name: "Ada", role: "YOUR ROLE" });
    const res = await POST(
      new Request("https://www.ffsahub.com/api/campaigns/cmp-1/test-send", {
        method: "POST",
        body: JSON.stringify({ to: "jackery.kilman@gmail.com" }),
      }),
      { params: Promise.resolve({ id: "cmp-1" }) }
    );
    expect(res.status).toBe(400);
    expect(state.sent).toBe(0);
  });
});

describe("POST /api/campaigns/[id]/test-send preview recipient allowlist", () => {
  const call = (body: unknown) =>
    POST(
      new Request("https://www.ffsahub.com/api/campaigns/cmp-1/test-send", {
        method: "POST",
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id: "cmp-1" }) }
    );

  beforeEach(() => {
    const c = plain({ name: "Ada", role: "Producer" });
    (c.body_source as { design: unknown }).design = { layout: "newsletter" };
    state.campaign = c;
  });

  it("allows jackery.kilman@gmail.com (case-insensitive)", async () => {
    const res = await call({ to: "Jackery.Kilman@Gmail.com" });
    expect(res.status).toBe(200);
    expect(state.sent).toBe(1);
  });

  it("defaults a missing recipient to the allowlisted address", async () => {
    const res = await call({});
    expect(res.status).toBe(200);
    expect((await res.json()).to).toBe("jackery.kilman@gmail.com");
    expect(state.sent).toBe(1);
  });

  it.each(["ada@example.com", "jack@ffsouthafrica.com", "jackery.kilman+x@gmail.com", "jackery.kilman@gmail.com.evil.com"])(
    "blocks %s with 403 and does not send",
    async (to) => {
      const res = await call({ to });
      expect(res.status).toBe(403);
      expect(state.sent).toBe(0);
    }
  );
});
