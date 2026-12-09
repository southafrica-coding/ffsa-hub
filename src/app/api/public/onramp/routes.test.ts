import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeAdmin, hasOp, type FakeQuery } from "@/lib/comms/testing/fake-admin";

const state = vi.hoisted(() => ({
  respond: (() => ({ data: null })) as (q: FakeQuery) => { data?: unknown; error?: unknown },
  admin: null as ReturnType<typeof fakeAdmin> | null,
  sent: [] as unknown[],
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => (state.admin = fakeAdmin(state.respond)),
}));
vi.mock("@/lib/email/resend-send", () => ({
  sendViaResend: async (i: unknown) => {
    state.sent.push(i);
    return { messageId: "sandbox-skipped-x", error: null };
  },
}));
vi.mock("@/lib/rate-limit", async (orig) => {
  const real = await orig<typeof import("@/lib/rate-limit")>();
  const mem = new real.InMemoryRateLimiter();
  return { ...real, getRateLimiter: () => mem };
});

import { POST as subscribe } from "./subscribe/route";
import { GET as confirmGet, POST as confirmPost } from "./confirm/route";
import { signSubscribeConfirmToken } from "@/lib/tokens/subscribe-confirm";

const LABEL = { id: "lbl-1", name: "FFSA Family", slug: "ffsa-family" };

beforeEach(() => {
  vi.stubEnv("UNSUBSCRIBE_TOKEN_SECRET", "test-secret-not-real");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("PREVIEW_WRITES_DISABLED", "");
  state.respond = (q) => {
    if (q.table === "labels") return { data: LABEL };
    if (q.table === "contacts" && hasOp(q, "insert")) return { data: { id: "c-new" } };
    return { data: null };
  };
  state.admin = null;
  state.sent = [];
});
afterEach(() => vi.unstubAllEnvs());

const post = (body: unknown) =>
  new Request("https://www.ffsahub.com/api/public/onramp/subscribe", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("POST /api/public/onramp/subscribe", () => {
  it("202 pending_confirmation and one confirmation email", async () => {
    const res = await subscribe(post({ slug: "ffsa-family", email: "a@example.com", firstName: "A", source: "share_link", consent: true }));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true, status: "pending_confirmation", label: "FFSA Family" });
    expect(state.sent).toHaveLength(1);
  });
  it("400 on bad JSON", async () => {
    expect((await subscribe(post("{"))).status).toBe(400);
  });
  it("429 carries Retry-After", async () => {
    let last: Response | null = null;
    for (let i = 0; i < 4; i++) {
      last = await subscribe(post({ slug: "ffsa-family", email: "rl@example.com", firstName: "A", source: "qr", consent: true }));
    }
    expect(last!.status).toBe(429);
    expect(Number(last!.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

const token = () =>
  signSubscribeConfirmToken({
    email: "a@example.com", firstName: "A", lastName: "", slug: "ffsa-family", source: "qr",
    sourceRef: null, requestedAt: Math.floor(Date.now() / 1000), ip: null, userAgent: null,
  });

describe("/api/public/onramp/confirm", () => {
  it("GET confirms and 303s to the list page", async () => {
    const res = await confirmGet(new Request(`https://www.ffsahub.com/api/public/onramp/confirm?token=${encodeURIComponent(token())}`));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://www.ffsahub.com/subscribe/ffsa-family?confirm=confirmed");
    expect(state.admin!.queries.some((q) => q.table === "contact_labels")).toBe(true);
  });
  it("GET with a bad token 303s with confirm=invalid", async () => {
    const res = await confirmGet(new Request("https://www.ffsahub.com/api/public/onramp/confirm?token=junk"));
    expect(res.headers.get("location")).toContain("confirm=invalid");
  });
  it("POST JSON confirms", async () => {
    const res = await confirmPost(new Request("https://x/api/public/onramp/confirm", { method: "POST", body: JSON.stringify({ token: token() }) }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, status: "confirmed" });
  });
  it("preview refuses to write", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const res = await confirmPost(new Request("https://x/api/public/onramp/confirm", { method: "POST", body: JSON.stringify({ token: token() }) }));
    expect(res.status).toBe(403);
    expect(state.admin).toBeNull();
  });
});
