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
  new Request(`https://www.ffsahub.com/api/email/unsubscribe?t=${encodeURIComponent(token)}`, {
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

describe("POST /api/email/unsubscribe (RFC 8058)", () => {
  it("a valid preferences token unsubscribes and stamps the campaign recipient", async () => {
    const res = await POST(oneClick(signPrefsToken("c-1", "cmp-1")));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, scope: "all" });

    const q = state.admin!.queries;
    const ins = q.find((x) => x.table === "unsubscribes" && hasOp(x, "insert"))!;
    expect(opOf(ins, "insert")!.args[0]).toMatchObject({
      contact_id: "c-1",
      label_id: null,
      source: "email_footer",
    });
    const contact = q.find((x) => x.table === "contacts" && hasOp(x, "update"))!;
    expect(opOf(contact, "update")!.args[0]).toEqual({ marketing_status: "unsubscribed_all" });
    const rec = q.find((x) => x.table === "campaign_recipients" && hasOp(x, "update"))!;
    expect(opOf(rec, "update")!.args[0]).toMatchObject({
      unsubscribed_at: expect.any(String),
    });
    expect(rec.ops.filter((o) => o.method === "eq").map((o) => o.args)).toEqual([
      ["campaign_id", "cmp-1"],
      ["contact_id", "c-1"],
    ]);
    expect(opOf(rec, "is")!.args).toEqual(["unsubscribed_at", null]);
    const ev = q.find((x) => x.table === "consent_events")!;
    expect(opOf(ev, "insert")!.args[0]).toMatchObject({
      contact_id: "c-1",
      kind: "unsubscribed",
      source: "email_footer",
    });
  });

  it("an invalid token is rejected without a database call or a reason", async () => {
    const t = signPrefsToken("c-secret", "cmp-1");
    const res = await POST(oneClick(t.slice(0, -2) + "zz"));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toEqual({ ok: false, error: "invalid_token" });
    expect(JSON.stringify(body)).not.toMatch(/c-secret|cmp-1|signature|malformed/);
    expect(state.admin).toBeNull();

    const missing = await POST(oneClick(""));
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({ ok: false, error: "invalid_token" });
    expect(state.admin).toBeNull();
  });

  it("a repeat POST is 200 and does not insert another unsubscribe or audit row", async () => {
    state.respond = (q) => (q.table === "unsubscribes" ? { data: { id: "u-1" } } : { data: null });
    const res = await POST(oneClick(signPrefsToken("c-1", "cmp-1")));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, scope: "all" });
    const q = state.admin!.queries;
    expect(q.some((x) => x.table === "unsubscribes" && hasOp(x, "insert"))).toBe(false);
    expect(q.some((x) => x.table === "activity_events" || x.table === "consent_events")).toBe(false);
    const contact = q.find((x) => x.table === "contacts" && hasOp(x, "update"))!;
    expect(opOf(contact, "update")!.args[0]).toEqual({ marketing_status: "unsubscribed_all" });
    expect(q.some((x) => x.table === "campaign_recipients" && hasOp(x, "update"))).toBe(true);
  });

  it("a token with no campaign does not touch campaign_recipients", async () => {
    const res = await POST(oneClick(signPrefsToken("c-1", null)));
    expect(res.status).toBe(200);
    expect(state.admin!.queries.some((x) => x.table === "campaign_recipients")).toBe(false);
  });
});

describe("GET /api/email/unsubscribe", () => {
  it("never unsubscribes; redirects to preferences with the same token", async () => {
    const t = signPrefsToken("c-1", null);
    const res = await GET(
      new Request(`https://www.ffsahub.com/api/email/unsubscribe?t=${encodeURIComponent(t)}`)
    );
    expect(res.status).toBe(303);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/preferences");
    expect(loc.searchParams.get("t")).toBe(t);
    expect(state.admin).toBeNull();
  });
});

describe("POST /api/email/unsubscribe token location and age", () => {
  it("accepts the token in the urlencoded body when the query string lost it", async () => {
    const t = signPrefsToken("c-1", "cmp-1");
    const res = await POST(
      new Request("https://www.ffsahub.com/api/email/unsubscribe", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: `List-Unsubscribe=One-Click&t=${encodeURIComponent(t)}`,
      })
    );
    expect(res.status).toBe(200);
  });

  it("accepts the workflow parameter name token=", async () => {
    const t = signPrefsToken("c-1", null);
    const res = await POST(
      new Request(`https://www.ffsahub.com/api/email/unsubscribe?token=${encodeURIComponent(t)}`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "List-Unsubscribe=One-Click",
      })
    );
    expect(res.status).toBe(200);
  });

  it("a legacy token older than 30 days still unsubscribes", async () => {
    const crypto = await import("crypto");
    const b64 = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const body = b64(Buffer.from(JSON.stringify({ c: "c-old", cmp: null, exp: Math.floor(Date.now() / 1000) - 60 * 86400 })));
    const sig = b64(crypto.createHmac("sha256", "test-secret-not-real").update(body).digest());
    const res = await POST(oneClick(`${body}.${sig}`));
    expect(res.status).toBe(200);
  });

  it("a tampered body token is rejected", async () => {
    const t = signPrefsToken("c-1", null);
    const res = await POST(
      new Request("https://www.ffsahub.com/api/email/unsubscribe", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: `List-Unsubscribe=One-Click&t=${encodeURIComponent(t.slice(0, -2) + "zz")}`,
      })
    );
    expect(res.status).toBe(400);
    expect(state.admin).toBeNull();
  });
});
