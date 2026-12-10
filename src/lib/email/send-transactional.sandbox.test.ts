import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeAdmin, hasOp, opOf, type FakeQuery } from "@/lib/comms/testing/fake-admin";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ admin: null as unknown, respond: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => state.admin,
}));
vi.mock("@/lib/email/program-email-documents", () => ({ loadProgramEmailAttachments: async () => [] }));
const sdk = vi.hoisted(() => ({ calls: 0 }));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: async () => { sdk.calls++; return { data: { id: "real-1" }, error: null }; } };
  },
}));

import { sendTransactional } from "./send-transactional";

beforeEach(() => {
  sdk.calls = 0;
  vi.stubEnv("RESEND_API_KEY", "re_test_not_real");
  vi.stubEnv("EMAIL_SANDBOX_ALLOWLIST", "");
  vi.spyOn(console, "info").mockImplementation(() => {});
  state.admin = fakeAdmin((q: FakeQuery) => (q.table === "email_messages" && hasOp(q, "insert") ? { data: { id: "ledger-1" } } : {}));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("sendTransactional in a sandbox (S1)", () => {
  it("makes no Resend call and ledgers the row as dropped, never sent", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const r = await sendTransactional({ to: "real@gmail.com", subject: "s", html: "h", category: "test" });
    expect(r).toEqual({ ok: true, id: null });
    expect(sdk.calls).toBe(0);
    const updates = (state.admin as ReturnType<typeof fakeAdmin>).queries
      .filter((q) => q.table === "email_messages" && hasOp(q, "update"))
      .map((q) => opOf(q, "update")!.args[0] as { status: string });
    expect(updates.map((u) => u.status)).toEqual(["dropped"]);
  });

  it("production still sends and ledgers sent", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    const r = await sendTransactional({ to: "real@gmail.com", subject: "s", html: "h", category: "test" });
    expect(r).toEqual({ ok: true, id: "real-1" });
    expect(sdk.calls).toBe(1);
    const updates = (state.admin as ReturnType<typeof fakeAdmin>).queries
      .filter((q) => q.table === "email_messages" && hasOp(q, "update"))
      .map((q) => opOf(q, "update")!.args[0] as { status: string });
    expect(updates.map((u) => u.status)).toEqual(["sent"]);
  });
});
