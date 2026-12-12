import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real Resend SDK is replaced by a recorder: any call that reaches it
// would have been a live Resend API call.
const calls = vi.hoisted(() => ({ send: [] as unknown[], batch: [] as unknown[] }));
vi.mock("resend", () => {
  class Resend {
    emails = {
      send: async (p: unknown) => {
        calls.send.push(p);
        return { data: { id: "real-1" }, error: null, headers: null };
      },
      create: async (p: unknown) => {
        calls.send.push(p);
        return { data: { id: "real-1" }, error: null, headers: null };
      },
      get: async () => ({ data: { id: "x" }, error: null }),
    };
    batch = {
      send: async (ps: unknown[]) => {
        calls.batch.push(ps);
        return { data: { data: ps.map((_, i) => ({ id: `real-b${i}` })) }, error: null, headers: null };
      },
      create: async (ps: unknown[]) => {
        calls.batch.push(ps);
        return { data: { data: ps.map((_, i) => ({ id: `real-b${i}` })) }, error: null, headers: null };
      },
    };
    broadcasts = { send: async () => { calls.send.push("broadcast"); return { data: { id: "b" }, error: null }; }, create: async () => { calls.send.push("broadcast"); return { data: { id: "b" }, error: null }; } };
    events = { send: async () => { calls.send.push("event"); return { data: { event: "e" }, error: null }; } };
    domains = { list: async () => ({ data: [], error: null }) };
  }
  return { Resend };
});

import {
  getEmailSendMode,
  planSandboxSend,
  isAllowlisted,
  sandboxAllowlist,
  isSandboxSkippedId,
  sandboxMessageId,
} from "./send-mode";
import { getResend } from "./resend";
import { sendViaResend, sendBatchViaResend } from "./resend-send";

const input = (to: string) => ({
  fromEmail: "noreply@ffsahub.com",
  fromName: "FFSA",
  to,
  subject: "Hello",
  html: "<p>Hi</p>",
});

beforeEach(() => {
  calls.send.length = 0;
  calls.batch.length = 0;
  vi.stubEnv("RESEND_API_KEY", "re_test_not_real");
  vi.stubEnv("EMAIL_SANDBOX_ALLOWLIST", "");
  vi.stubEnv("EMAIL_SANDBOX_REDIRECT", "");
  vi.stubEnv("EMAIL_SEND_MODE", "");
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("getEmailSendMode", () => {
  it("is live only in production", () => {
    expect(getEmailSendMode({ VERCEL_ENV: "production" })).toBe("live");
    expect(getEmailSendMode({ VERCEL_ENV: "preview" })).toBe("sandbox");
    expect(getEmailSendMode({ VERCEL_ENV: "development" })).toBe("sandbox");
    expect(getEmailSendMode({})).toBe("sandbox");
  });
  it("EMAIL_SEND_MODE=sandbox forces sandbox in production", () => {
    expect(getEmailSendMode({ VERCEL_ENV: "production", EMAIL_SEND_MODE: "sandbox" })).toBe("sandbox");
  });
  it("EMAIL_SEND_MODE=live cannot turn a preview live", () => {
    expect(getEmailSendMode({ VERCEL_ENV: "preview", EMAIL_SEND_MODE: "live" })).toBe("sandbox");
  });
});

describe("allowlist", () => {
  it("matches whole addresses and @domains, case-insensitively", () => {
    const allow = sandboxAllowlist({ EMAIL_SANDBOX_ALLOWLIST: "Jack@Example.com, @ffsahub.com" });
    expect(isAllowlisted("jack@example.com", allow)).toBe(true);
    expect(isAllowlisted("Name <x@ffsahub.com>", allow)).toBe(true);
    expect(isAllowlisted("x@evil-ffsahub.com", allow)).toBe(false);
    expect(isAllowlisted("other@example.com", allow)).toBe(false);
  });
  it("a multi-address string is allowed only if EVERY address is", () => {
    expect(isAllowlisted("x@evil.com, y@ffsahub.com", ["@ffsahub.com"])).toBe(false);
    expect(isAllowlisted("x@ffsahub.com, y@ffsahub.com", ["@ffsahub.com"])).toBe(true);
  });
  it("a payload with no subject gets a clean [Sandbox] subject", () => {
    const p = planSandboxSend({ to: "a@ffsahub.com" } as never, { EMAIL_SANDBOX_ALLOWLIST: "@ffsahub.com" });
    expect((p.send as unknown as { subject: string }).subject).toBe("[Sandbox]");
  });
  it("planSandboxSend skips when no one is allowlisted and nothing redirects", () => {
    expect(planSandboxSend({ to: "a@b.co", subject: "s" }, {}).send).toBeNull();
  });
  it("reroutes to EMAIL_SANDBOX_REDIRECT and marks the subject", () => {
    const p = planSandboxSend(
      { to: ["a@b.co"], cc: "c@d.co", subject: "s" },
      { EMAIL_SANDBOX_REDIRECT: "delivered@resend.dev" }
    );
    expect(p.send).toMatchObject({ to: ["delivered@resend.dev"], cc: undefined, subject: "[Sandbox] s" });
    expect((p.send as { headers?: Record<string, string> } | null)?.headers?.["X-FFSA-Sandbox-Rerouted"]).toBe("2");
  });
});

describe("outside production nothing reaches Resend", () => {
  for (const env of ["preview", "development", undefined]) {
    it(`VERCEL_ENV=${env ?? "(unset)"}: single, batch and raw sends make zero calls`, async () => {
      vi.stubEnv("VERCEL_ENV", env as string);
      const one = await sendViaResend(input("real.person@gmail.com"));
      expect(one.error).toBeNull();
      expect(one.messageId).toMatch(/^sandbox-skipped-/);

      const batch = await sendBatchViaResend([input("a@gmail.com"), input("b@gmail.com")], "k1");
      expect(batch.error).toBeNull();
      expect(batch.results.every((r) => r.messageId?.startsWith("sandbox-skipped-"))).toBe(true);

      // A raw caller (send-transactional, invites, prayer room …) is covered too.
      await getResend().emails.send({ from: "a@ffsahub.com", to: "c@gmail.com", subject: "x", html: "x" });
      // The SDK's documented aliases are guarded too.
      await getResend().emails.create({ from: "a@ffsahub.com", to: "c@gmail.com", subject: "x", html: "x" });
      await getResend().batch.create([{ from: "a@ffsahub.com", to: "c@gmail.com", subject: "x", html: "x" }]);

      expect(calls.send).toHaveLength(0);
      expect(calls.batch).toHaveLength(0);
    });
  }

  it("broadcasts, events and email updates are refused, not sent", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const r = getResend() as unknown as Record<string, Record<string, (...a: unknown[]) => Promise<{ error: { name: string } | null }>>>;
    for (const res of [await r.broadcasts.send("b1"), await r.broadcasts.create({}), await r.events.send({}), await r.emails.update({})]) {
      expect(res.error?.name).toBe("sandbox_blocked");
    }
    expect(calls.send).toHaveLength(0);
  });

  it("non-send members still pass through", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    await expect(getResend().domains.list()).resolves.toMatchObject({ error: null });
  });

  it("allowlisted recipients are delivered; others in a batch are skipped in place", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("EMAIL_SANDBOX_ALLOWLIST", "@ffsahub.com");
    const r = await sendBatchViaResend([input("a@gmail.com"), input("me@ffsahub.com"), input("b@gmail.com")], "k2");
    expect(calls.batch).toHaveLength(1);
    const sent = calls.batch[0] as { to: string[]; subject: string }[];
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: ["me@ffsahub.com"], subject: "[Sandbox] Hello" });
    expect(r.results[0].messageId).toMatch(/^sandbox-skipped-/);
    expect(r.results[1].messageId).toBe("real-b0");
    expect(r.results[2].messageId).toMatch(/^sandbox-skipped-/);
  });
});

describe("production is live", () => {
  it("sends to the real recipient", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const r = await sendViaResend(input("real.person@gmail.com"));
    expect(r.messageId).toBe("real-1");
    expect(calls.send).toHaveLength(1);
    expect(calls.send[0]).toMatchObject({ to: ["real.person@gmail.com"], subject: "Hello" });
    await sendBatchViaResend([input("a@gmail.com")], "k3");
    expect(calls.batch).toHaveLength(1);
  });
});

describe("isSandboxSkippedId", () => {
  it("recognises the placeholder id only", () => {
    expect(isSandboxSkippedId(sandboxMessageId())).toBe(true);
    expect(isSandboxSkippedId("3f1c0a52-real")).toBe(false);
    expect(isSandboxSkippedId(null)).toBe(false);
  });
});
