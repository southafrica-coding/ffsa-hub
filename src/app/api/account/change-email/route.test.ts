import { beforeEach, describe, expect, it, vi } from "vitest";

type User = { id: string; email: string | null };
type Audit = { action: string; changes: unknown; user_id: string; resource_id: string };

const state = vi.hoisted(() => ({
  user: { id: "u1", email: "old@example.com" } as User | null,
  passwordOk: true,
  hasPassword: true,
  taken: false,
  sendOk: true,
  sendReturnsError: false,
  limited: false,
  auditError: null as { message: string } | null,
  auditCreatedAt: "2026-11-30T10:00:05.200Z",
  pending: null as string | null,
  signedOut: 0,
  sends: [] as Array<{ to: string; subject: string; html: string }>,
  audits: [] as Audit[],
  token: "tok",
  tokenIat: undefined as number | undefined,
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
        in: () => b,
        order: () => b,
        limit: () => b,
        maybeSingle: async () => {
          if (table === "audit_logs") {
            if (!state.pending) return { data: null, error: null };
            return {
              data: {
                action: "email_change_requested",
                changes: { to: state.pending },
                created_at: "2026-11-30T10:00:00.000Z",
              },
              error: null,
            };
          }
          return { data: { first_name: "Ada" }, error: null };
        },
        insert: (row: Audit) => {
          const run = async () => {
            if (table === "audit_logs") {
              if (state.auditError) return { data: null, error: state.auditError };
              state.audits.push(row);
              return { data: { created_at: state.auditCreatedAt }, error: null };
            }
            return { data: row, error: null };
          };
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const chain: any = {
            select: () => chain,
            single: () => run(),
            then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
              run().then(resolve, reject),
          };
          return chain;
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
      signOut: async () => {
        state.signedOut += 1;
        return { error: null };
      },
    },
  }),
}));

vi.mock("@/lib/tokens/email-change", () => ({
  signEmailChangeToken: (userId: string, email: string, issuedAt?: number) => {
    state.token = `${userId}:${email}`;
    state.tokenIat = issuedAt;
    return state.token;
  },
}));

vi.mock("@/lib/email/templates/email-change", () => ({
  emailChangeConfirmHtml: ({ confirmUrl, newEmail }: { confirmUrl: string; newEmail: string }) =>
    `confirm:${newEmail}:${confirmUrl}`,
  emailChangeRequestedNoticeHtml: ({ oldEmail, newEmail }: { oldEmail: string; newEmail: string }) =>
    `notice:${oldEmail}:${newEmail}:wasn't you? contact the office`,
}));

vi.mock("@/lib/email/resend", () => ({
  getResend: () => ({
    emails: {
      send: async (msg: { to: string; subject: string; html: string }) => {
        if (!state.sendOk) throw new Error("resend down");
        if (state.sendReturnsError) return { data: null, error: { message: "resend error" } };
        state.sends.push(msg);
        return { data: { id: "s1" }, error: null };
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

vi.mock("@/lib/auth/account-state", () => ({
  userHasPassword: async () => state.hasPassword,
}));

vi.mock("@/lib/rate-limit", () => ({
  getRateLimiter: () => ({
    hit: async () => ({
      allowed: !state.limited,
      remaining: 0,
      resetAt: new Date(Date.now() + 3_600_000),
    }),
  }),
  retryAfterSeconds: () => 3600,
}));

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
  state.hasPassword = true;
  state.taken = false;
  state.sendOk = true;
  state.sendReturnsError = false;
  state.limited = false;
  state.auditError = null;
  state.auditCreatedAt = "2026-11-30T10:00:05.200Z";
  state.pending = null;
  state.signedOut = 0;
  state.sends = [];
  state.audits = [];
  state.tokenIat = undefined;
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

  it("429 before the password check when the person is rate-limited", async () => {
    state.limited = true;
    state.passwordOk = false;
    const res = await post({ newEmail: "new@example.com", currentPassword: "pw" });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("3600");
    expect(state.signedOut).toBe(0);
    expect(state.sends).toHaveLength(0);
  });

  it("403 when the current password is wrong", async () => {
    state.passwordOk = false;
    const res = await post({ newEmail: "new@example.com", currentPassword: "wrong" });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/password is incorrect/i);
    expect(state.sends).toHaveLength(0);
    expect(state.signedOut).toBe(0);
  });

  it("403 with a setup hint when the account has no password", async () => {
    state.passwordOk = false;
    state.hasPassword = false;
    const res = await post({ newEmail: "new@example.com", currentPassword: "x" });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/Forgot password/i);
  });

  it("409 when the address is already in use", async () => {
    state.taken = true;
    const res = await post({ newEmail: "taken@example.com", currentPassword: "pw" });
    expect(res.status).toBe(409);
    expect(state.sends).toHaveLength(0);
    expect(state.signedOut).toBe(1);
  });

  it("500 when the confirmation email cannot be sent", async () => {
    state.sendOk = false;
    const res = await post({ newEmail: "new@example.com", currentPassword: "pw" });
    expect(res.status).toBe(500);
    expect(state.audits).toHaveLength(1);
    expect(state.sends).toHaveLength(0);
  });

  it("500 when Resend returns an error for the confirmation email", async () => {
    state.sendReturnsError = true;
    const res = await post({ newEmail: "new@example.com", currentPassword: "pw" });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toMatch(/confirmation email/i);
    expect(state.sends).toHaveLength(0);
  });

  it("500 when the audit insert fails, before any mail is sent", async () => {
    state.auditError = { message: "audit down" };
    const res = await post({ newEmail: "new@example.com", currentPassword: "pw" });
    expect(res.status).toBe(500);
    expect(state.sends).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });

  it("sends a confirmation link, notifies the old address, and records the request", async () => {
    const res = await post({ newEmail: "  New@Example.com ", currentPassword: "pw" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, email: "new@example.com" });
    expect(state.signedOut).toBe(1);
    expect(state.sends.map((s) => s.to)).toEqual(["new@example.com", "old@example.com"]);
    expect(state.sends[0]?.html).toContain("https://www.ffsahub.com/account/confirm-email?token=");
    expect(state.sends[1]?.html).toMatch(/wasn't you\? contact the office/i);
    expect(state.audits).toEqual([
      expect.objectContaining({
        user_id: "u1",
        action: "email_change_requested",
        resource_id: "u1",
        changes: { from: "old@example.com", to: "new@example.com" },
      }),
    ]);
    expect(state.tokenIat).toBe(Math.floor(Date.parse("2026-11-30T10:00:05.200Z") / 1000));
  });
});

describe("DELETE /api/account/change-email", () => {
  it("401 when signed out", async () => {
    state.user = null;
    expect((await DELETE()).status).toBe(401);
  });

  it("404 when nothing is pending", async () => {
    state.pending = null;
    const res = await DELETE();
    expect(res.status).toBe(404);
    expect(state.audits).toHaveLength(0);
  });

  it("500 when the cancel cannot be recorded", async () => {
    state.pending = "new@example.com";
    state.auditError = { message: "audit down" };
    const res = await DELETE();
    expect(res.status).toBe(500);
    expect(state.audits).toHaveLength(0);
  });

  it("records a cancellation when a change is pending", async () => {
    state.pending = "new@example.com";
    const res = await DELETE();
    expect(res.status).toBe(200);
    expect(state.audits).toEqual([
      expect.objectContaining({
        action: "email_change_cancelled",
        user_id: "u1",
        changes: { from: "old@example.com", to: "new@example.com" },
      }),
    ]);
  });
});
