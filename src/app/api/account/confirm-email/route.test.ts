import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  applied: {
    ok: true as const,
    email: "new@example.com",
    from: "old@example.com" as string | null,
    contactSync: "updated_primary" as const,
  },
  calls: [] as Array<{ userId: string; newEmail: string; issuedAt?: number }>,
  notices: [] as string[],
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    tag: "admin",
    from: () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {
        select: () => b,
        eq: () => b,
        maybeSingle: async () => ({ data: { first_name: "Ada" }, error: null }),
      };
      return b;
    },
  }),
}));

vi.mock("@/lib/users/apply-email-change", () => ({
  applyConfirmedEmailChange: async (
    _admin: unknown,
    args: { userId: string; newEmail: string; issuedAt?: number }
  ) => {
    state.calls.push(args);
    return state.applied;
  },
}));

vi.mock("@/lib/email/resend", () => ({
  getResend: () => ({
    emails: {
      send: async (msg: { to: string }) => {
        state.notices.push(msg.to);
        return { id: "n1" };
      },
    },
  }),
}));

import { signEmailChangeToken } from "@/lib/tokens/email-change";
import { POST } from "./route";

function post(body: unknown) {
  return POST(
    new Request("https://hub.test/api/account/confirm-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  state.applied = {
    ok: true,
    email: "new@example.com",
    from: "old@example.com",
    contactSync: "updated_primary",
  };
  state.calls = [];
  state.notices = [];
  process.env.UNSUBSCRIBE_TOKEN_SECRET = "test-email-change-secret";
});

describe("POST /api/account/confirm-email", () => {
  it("400 on a missing or malformed token", async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ token: "nope" })).status).toBe(400);
    expect(state.calls).toHaveLength(0);
  });

  it("applies a valid token and returns the new address", async () => {
    const token = signEmailChangeToken("u1", "new@example.com");
    const res = await post({ token });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, email: "new@example.com" });
    expect(state.calls).toEqual([
      expect.objectContaining({ userId: "u1", newEmail: "new@example.com", issuedAt: expect.any(Number) }),
    ]);
    expect(state.notices).toEqual(["old@example.com"]);
  });

  it("forwards a helper failure (cancelled or taken)", async () => {
    state.applied = { ok: false, status: 409, error: "That email is now in use by another account." } as never;
    const token = signEmailChangeToken("u1", "busy@example.com");
    const res = await post({ token });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/in use by another account/i);
  });
});
