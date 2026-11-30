import { beforeEach, describe, expect, it, vi } from "vitest";

type User = { id: string; email: string | null };
type Audit = { action: string; changes: unknown; user_id: string; resource_id: string };

const state = vi.hoisted(() => ({
  user: { id: "u1", email: "old@example.com" } as User | null,
  passwordOk: true,
  taken: false,
  sendOk: true,
  sends: [] as Array<{ to: string; subject: string; html: string }>,
  audits: [] as Audit[],
  token: "tok",
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: null }) },
  }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {
        select: () => b,
        eq: () => b,
        maybeSingle: async () => ({ data: { first_name: "Ada" }, error: null }),
        insert: async (row: Audit) => {
          if (table === "audit_logs") state.audits.push(row);
          return { data: row, error: null };
        },
      };
      return b;
    },
  }),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      signInWithPassword: async () => ({ error: state.passwordOk ? null : { message: "invalid" } }),
    },
  }),
}));

vi.mock("@/lib/tokens/email-change", () => ({
  signEmailChangeToken: (userId: string, email: string) => {
    state.token = `${userId}:${email}`;
    return state.token;
  },
}));

vi.mock("@/lib/email/templates/email-change", () => ({
  emailChangeConfirmHtml: ({ confirmUrl, newEmail }: { confirmUrl: string; newEmail: string }) =>
    `confirm:${newEmail}:${confirmUrl}`,
}));

vi.mock("@/lib/email/resend", () => ({
  getResend: () => ({
    emails: {
      send: async (msg: { to: string; subject: string; html: string }) => {
        if (!state.sendOk) throw new Error("resend down");
        state.sends.push(msg);
        return { id: "s1" };
      },
    },
  }),
}));

vi.mock("@/lib/users/apply-email-change", async () => {
  const actual = await vi.importActual<typeof import("@/lib/users/apply-email-change")>(
    "@/lib/users/apply-email-change"
  );
  return {
    ...actual,
    emailTakenByAnother: async () => state.taken,
  };
});

import { DELETE, POST } from "./route";

function post(body: unknown) {
  return POST(
    new Request("https://hub.test/api/account/change-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  state.user = { id: "u1", email: "old@example.com" };
  state.passwordOk = true;
  state.taken = false;
  state.sendOk = true;
  state.sends = [];
  state.audits = [];
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon";
  process.env.NEXT_PUBLIC_SITE_URL = "https://www.ffsahub.com";
});

describe("POST /api/account/change-email", () => {
  it("401 when signed out", async () => {
    state.user = null;
    expect((await post({ newEmail: "new@example.com", currentPassword: "x" })).status).toBe(401);
  });

  it("400 on an invalid or unchanged address", async () => {
    expect((await post({ newEmail: "nope", currentPassword: "pw" })).status).toBe(400);
    const same = await post({ newEmail: "OLD@example.com", currentPassword: "pw" });
    expect(same.status).toBe(400);
    expect((await same.json()).error).toMatch(/already your email/i);
  });

  it("403 when the current password is wrong", async () => {
    state.passwordOk = false;
    const res = await post({ newEmail: "new@example.com", currentPassword: "wrong" });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/password is incorrect/i);
    expect(state.sends).toHaveLength(0);
  });

  it("409 when the address is already in use", async () => {
    state.taken = true;
    const res = await post({ newEmail: "taken@example.com", currentPassword: "pw" });
    expect(res.status).toBe(409);
    expect(state.sends).toHaveLength(0);
  });

  it("500 when the confirmation email cannot be sent", async () => {
    state.sendOk = false;
    const res = await post({ newEmail: "new@example.com", currentPassword: "pw" });
    expect(res.status).toBe(500);
    expect(state.audits).toHaveLength(0);
  });

  it("sends a confirmation link and records the request", async () => {
    const res = await post({ newEmail: "  New@Example.com ", currentPassword: "pw" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, email: "new@example.com" });
    expect(state.sends).toHaveLength(1);
    expect(state.sends[0]?.to).toBe("new@example.com");
    expect(state.sends[0]?.html).toContain("https://www.ffsahub.com/account/confirm-email?token=");
    expect(state.audits).toEqual([
      expect.objectContaining({
        user_id: "u1",
        action: "email_change_requested",
        resource_id: "u1",
        changes: { from: "old@example.com", to: "new@example.com" },
      }),
    ]);
  });
});

describe("DELETE /api/account/change-email", () => {
  it("401 when signed out", async () => {
    state.user = null;
    expect((await DELETE()).status).toBe(401);
  });

  it("records a cancellation", async () => {
    const res = await DELETE();
    expect(res.status).toBe(200);
    expect(state.audits).toEqual([
      expect.objectContaining({
        action: "email_change_cancelled",
        user_id: "u1",
        changes: { from: "old@example.com" },
      }),
    ]);
  });
});
