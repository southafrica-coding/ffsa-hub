// The 07:00 legal reminder: fails closed without CRON_SECRET, and stays a dry
// run (no send, no claim row) until LEGAL_REMINDERS_ACTIVE=1 on production.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ loads: 0, sends: 0, inserts: 0 }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "legal_reminder_sends") {
        return {
          insert: async () => (h.inserts++, { error: null }),
          update: () => ({ eq: async () => ({ error: null }) }),
        };
      }
      // legal_access: one owner
      const q = {
        select: () => q,
        eq: () => q,
        is: async () => ({ data: [{ ends_on: null, users: { email: "owner@example.org", is_active: true } }], error: null }),
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/legal/reminder-data", () => ({
  loadReminder: async () => (h.loads++, { today: [{ kind: "document", id: "d1" }], open: [] }),
}));
vi.mock("@/lib/legal/reminders", () => ({
  shouldSend: () => true,
  reminderEmail: () => ({ subject: "Legal papers", html: "<p>x</p>", text: "x" }),
}));
vi.mock("@/lib/email/send-transactional", () => ({
  sendTransactional: async () => (h.sends++, { ok: true }),
}));

import { GET } from "./route";

const call = () => GET(new Request("http://x", { headers: { authorization: "Bearer s3cret" } }));

beforeEach(() => {
  h.loads = 0;
  h.sends = 0;
  h.inserts = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/cron/legal-reminders", () => {
  it("refuses a call without the cron secret", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    const res = await GET(new Request("http://x"));
    expect(res.status).toBe(401);
    expect(h.loads).toBe(0);
  });

  it("refuses every call when CRON_SECRET isn't set", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const res = await GET(new Request("http://x", { headers: { authorization: "Bearer " } }));
    expect(res.status).toBe(401);
    expect(h.loads).toBe(0);
  });

  it("is a dry run until LEGAL_REMINDERS_ACTIVE=1, even on production", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("LEGAL_REMINDERS_ACTIVE", "");
    const body = await (await call()).json();
    expect(body).toMatchObject({ dryRun: true, recipients: 1 });
    expect(h.sends).toBe(0);
    expect(h.inserts).toBe(0);
  });

  it("is a dry run off production, even when switched on", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("LEGAL_REMINDERS_ACTIVE", "1");
    const body = await (await call()).json();
    expect(body).toMatchObject({ dryRun: true });
    expect(h.sends).toBe(0);
    expect(h.inserts).toBe(0);
  });
});
