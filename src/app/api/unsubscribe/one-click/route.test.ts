import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeAdmin, hasOp, opOf, type FakeQuery } from "@/lib/comms/testing/fake-admin";

const state = vi.hoisted(() => ({
  respond: (() => ({ data: null })) as (q: FakeQuery) => { data?: unknown; error?: unknown },
  admin: null as ReturnType<typeof fakeAdmin> | null,
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => (state.admin = fakeAdmin(state.respond)),
}));

import { GET, POST } from "./route";
import { signPrefsToken } from "@/lib/tokens/unsubscribe";

const oneClick = (token: string, body = "List-Unsubscribe=One-Click") =>
  new Request(`https://www.ffsahub.com/api/unsubscribe/one-click?token=${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "Gmail" },
    body,
  });

beforeEach(() => {
  vi.stubEnv("UNSUBSCRIBE_TOKEN_SECRET", "test-secret-not-real");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("PREVIEW_WRITES_DISABLED", "");
  state.respond = () => ({ data: null });
  state.admin = null;
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/unsubscribe/one-click (RFC 8058)", () => {
  it("Gmail/Yahoo form POST: 200 and a global unsubscribe with evidence", async () => {
    const res = await POST(oneClick(signPrefsToken("c-1", "cmp-1")));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, scope: "all" });

    const q = state.admin!.queries;
    const ins = q.find((x) => x.table === "unsubscribes" && hasOp(x, "insert"))!;
    expect(opOf(ins, "insert")!.args[0]).toMatchObject({ contact_id: "c-1", label_id: null, source: "email_footer" });
    const contact = q.find((x) => x.table === "contacts")!;
    expect(opOf(contact, "update")!.args[0]).toEqual({ marketing_status: "unsubscribed_all" });
    const ev = q.find((x) => x.table === "consent_events")!;
    expect(opOf(ev, "insert")!.args[0]).toMatchObject({ contact_id: "c-1", kind: "unsubscribed", source: "email_footer" });
  });

  it("already unsubscribed: 200, no new unsubscribes row, no duplicate audit rows — but the status update still runs", async () => {
    state.respond = (q) => (q.table === "unsubscribes" ? { data: { id: "u-1" } } : { data: null });
    const res = await POST(oneClick(signPrefsToken("c-1", null)));
    expect(res.status).toBe(200);
    const q = state.admin!.queries;
    expect(q.some((x) => x.table === "unsubscribes" && hasOp(x, "insert"))).toBe(false);
    expect(q.some((x) => x.table === "activity_events" || x.table === "consent_events")).toBe(false);
    const contact = q.find((x) => x.table === "contacts" && hasOp(x, "update"))!;
    expect(opOf(contact, "update")!.args[0]).toEqual({ marketing_status: "unsubscribed_all" });
  });

  it("retry after a half-finished attempt repairs marketing_status (row exists, status was never set)", async () => {
    state.respond = (q) => (q.table === "unsubscribes" ? { data: { id: "u-1" } } : { data: null });
    await POST(oneClick(signPrefsToken("c-1", null)));
    const contact = state.admin!.queries.find((x) => x.table === "contacts")!;
    expect(opOf(contact, "eq")!.args).toEqual(["id", "c-1"]);
    expect(contact.ops.filter((o) => o.method === "eq")[1].args).toEqual(["marketing_status", "subscribed"]);
  });

  it("a failing status update is a 500 so the mailbox provider retries", async () => {
    state.respond = (q) => (q.table === "contacts" ? { error: { message: "db down" } } : { data: null });
    expect((await POST(oneClick(signPrefsToken("c-1", null)))).status).toBe(500);
  });

  it("a concurrent duplicate (23505) is still 200", async () => {
    state.respond = (q) => (q.table === "unsubscribes" && hasOp(q, "insert") ? { error: { code: "23505" } } : { data: null });
    expect((await POST(oneClick(signPrefsToken("c-1", null)))).status).toBe(200);
  });

  it("honours an empty body too (the URL identifies the request)", async () => {
    expect((await POST(oneClick(signPrefsToken("c-1", null), ""))).status).toBe(200);
  });

  it("an old (pre-0B, expired-exp) token still works", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const t = signPrefsToken("c-old", null);
    vi.setSystemTime(new Date("2026-04-15T00:00:00Z"));
    expect((await POST(oneClick(t))).status).toBe(200);
    vi.useRealTimers();
  });

  it("tampered or missing token: 400, no database", async () => {
    const t = signPrefsToken("c-1", null);
    expect((await POST(oneClick(t.slice(0, -2) + "zz"))).status).toBe(400);
    expect((await POST(oneClick(""))).status).toBe(400);
    expect(state.admin).toBeNull();
  });

  it("preview deployments refuse to write", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const res = await POST(oneClick(signPrefsToken("c-1", null)));
    expect(res.status).toBe(403);
    expect(state.admin).toBeNull();
  });
});

describe("GET /api/unsubscribe/one-click", () => {
  it("never unsubscribes; redirects to the preferences page", async () => {
    const t = signPrefsToken("c-1", null);
    const res = await GET(new Request(`https://www.ffsahub.com/api/unsubscribe/one-click?token=${encodeURIComponent(t)}`));
    expect(res.status).toBe(303);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/preferences");
    expect(loc.searchParams.get("t")).toBe(t);
    expect(state.admin).toBeNull();
  });
});
