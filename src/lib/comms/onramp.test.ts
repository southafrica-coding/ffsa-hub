import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Never a real database: the admin client module is stubbed out entirely.
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { throw new Error("no DB in tests"); } }));
import { fakeAdmin, opOf, hasOp, type FakeQuery } from "./testing/fake-admin";
import {
  requestSubscription,
  confirmSubscription,
  optInFromPublicForm,
  consentFieldsFor,
  consentEventSourceFor,
  type OnrampDeps,
} from "./onramp";
import { signSubscribeConfirmToken } from "@/lib/tokens/subscribe-confirm";
import { CONSENT_BASES, CONSENT_SOURCES, ONRAMP_SOURCES } from "./contracts";
import { InMemoryRateLimiter } from "@/lib/rate-limit";

const NOW = Date.parse("2026-12-09T10:00:00Z");
const LABEL = { id: "lbl-1", name: "FFSA Family", slug: "ffsa-family" };
const ctx = { ip: "203.0.113.9", userAgent: "UA" };

const good = {
  slug: "ffsa-family",
  email: "Ann@Example.com",
  firstName: "Ann",
  source: "qr",
  consent: true,
};

function deps(over: Partial<OnrampDeps> = {}, respond?: (q: FakeQuery) => { data?: unknown; error?: unknown }) {
  const admin = fakeAdmin(respond ?? ((q) => (q.table === "labels" ? { data: LABEL } : {})));
  const send = vi.fn(async () => ({ messageId: "m1", error: null }));
  const limiter = new InMemoryRateLimiter(() => NOW);
  const d: OnrampDeps = {
    admin: () => admin,
    send,
    limiter: () => limiter,
    now: () => NOW,
    appUrl: "https://hub.test",
    log: () => {},
    ...over,
  };
  return { d, admin, send };
}

beforeEach(() => vi.stubEnv("UNSUBSCRIBE_TOKEN_SECRET", "test-secret-not-real"));
afterEach(() => vi.unstubAllEnvs());

describe("contracts mirror Hub Data 0C", () => {
  it("has exactly the 0C CHECK values", () => {
    expect(CONSENT_BASES).toEqual(["consent", "existing_relationship", "legacy_unverified"]);
    expect(CONSENT_SOURCES).toEqual([
      "qr", "share_link", "event_checkin", "form_opt_in", "ticket_purchase",
      "school_application", "donation", "import", "admin", "api",
    ]);
    expect(ONRAMP_SOURCES).toEqual(["qr", "share_link", "event_checkin", "form_opt_in"]);
  });
  it("maps on-ramps to 187's consent_events vocabulary", () => {
    expect(consentEventSourceFor("form_opt_in")).toBe("web_form");
    expect(consentEventSourceFor("event_checkin")).toBe("event_signup");
    expect(consentEventSourceFor("qr")).toBe("web_form");
    expect(consentEventSourceFor("share_link")).toBe("web_form");
  });
  it("consent fields: basis consent, the on-ramp source, the confirm time", () => {
    expect(consentFieldsFor("share_link", NOW)).toEqual({
      consent_basis: "consent",
      consent_source: "share_link",
      consent_at: "2026-12-09T10:00:00.000Z",
    });
  });
});

describe("requestSubscription", () => {
  it("sends a confirmation email and writes nothing to contacts", async () => {
    const { d, admin, send } = deps();
    const r = await requestSubscription(good, ctx, d);
    expect(r).toEqual({ status: 202, body: { ok: true, status: "pending_confirmation", label: "FFSA Family" } });
    expect(send).toHaveBeenCalledTimes(1);
    const mail = (send.mock.calls[0] as unknown[])[0] as { to: string; html: string; text: string; category: string };
    expect(mail.to).toBe("ann@example.com");
    expect(mail.category).toBe("onramp_confirm");
    expect(mail.text).toContain("https://hub.test/api/public/onramp/confirm?token=c1.");
    expect(mail.html).toContain("94 Steve Biko St");
    expect(admin.queries.map((q) => q.table)).toEqual(["labels"]);
  });

  it("honeypot: same answer, no lookup, no email", async () => {
    const { d, admin, send } = deps();
    const r = await requestSubscription({ ...good, website: "http://spam" }, ctx, d);
    expect(r.status).toBe(202);
    expect(r.body).toMatchObject({ ok: true, status: "pending_confirmation" });
    expect(send).not.toHaveBeenCalled();
    expect(admin.queries).toHaveLength(0);
  });

  it.each([
    [{ source: "facebook" }, "source"],
    [{ source: "form_optin" }, "source"],
    [{ consent: false }, "consent"],
    [{ consent: "true" }, "consent"],
    [{ email: "nope" }, "email"],
    [{ firstName: " " }, "firstName"],
    [{ slug: "" }, "slug"],
  ])("rejects %o (%s)", async (patch, field) => {
    const { d, send } = deps();
    const r = await requestSubscription({ ...good, ...patch }, ctx, d);
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ ok: false, error: "invalid", field });
    expect(send).not.toHaveBeenCalled();
  });

  it("404 for a label that is not public", async () => {
    const { d, send } = deps({}, () => ({ data: null }));
    const r = await requestSubscription(good, ctx, d);
    expect(r.status).toBe(404);
    expect(send).not.toHaveBeenCalled();
  });

  it("rate limits per address (3/hour) with a retry time", async () => {
    const { d, send } = deps();
    for (let i = 0; i < 3; i++) expect((await requestSubscription(good, { ip: `10.0.0.${i}`, userAgent: null }, d)).status).toBe(202);
    const r = await requestSubscription(good, { ip: "10.0.0.9", userAgent: null }, d);
    expect(r.status).toBe(429);
    expect(r.body).toMatchObject({ ok: false, error: "rate_limited" });
    expect((r.body as { retryAfter: number }).retryAfter).toBeGreaterThan(0);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("rate limits per IP (10 / 10 min)", async () => {
    const { d } = deps();
    for (let i = 0; i < 10; i++) {
      expect((await requestSubscription({ ...good, email: `p${i}@example.com` }, ctx, d)).status).toBe(202);
    }
    expect((await requestSubscription({ ...good, email: "p11@example.com" }, ctx, d)).status).toBe(429);
  });

  it("a send failure is a 500, not a false success", async () => {
    const { d } = deps({ send: vi.fn(async () => ({ messageId: null, error: "boom" })) });
    expect((await requestSubscription(good, ctx, d)).status).toBe(500);
  });
});

function tokenFor(over: Partial<Parameters<typeof signSubscribeConfirmToken>[0]> = {}) {
  return signSubscribeConfirmToken({
    email: "ann@example.com",
    firstName: "Ann",
    lastName: "",
    slug: "ffsa-family",
    source: "event_checkin",
    sourceRef: "event:e1",
    requestedAt: Math.floor(NOW / 1000) - 3600,
    ip: "203.0.113.9",
    userAgent: "UA",
    ...over,
  });
}

describe("confirmSubscription", () => {
  it("creates the contact, adds the label, writes 0C consent fields and evidence", async () => {
    const { d, admin } = deps({}, (q) => {
      if (q.table === "labels") return { data: LABEL };
      if (q.table === "contacts" && hasOp(q, "insert")) return { data: { id: "c-new" } };
      return { data: null };
    });
    const r = await confirmSubscription(tokenFor(), d);
    expect(r).toEqual({ ok: true, status: "confirmed", label: "FFSA Family", slug: "ffsa-family" });

    const insert = admin.queries.find((q) => q.table === "contacts" && hasOp(q, "insert"))!;
    expect(opOf(insert, "insert")!.args[0]).toMatchObject({ email: "ann@example.com", marketing_status: "subscribed" });

    const consent = admin.queries.find(
      (q) => q.table === "contacts" && hasOp(q, "update") && (opOf(q, "update")!.args[0] as object).hasOwnProperty("consent_basis")
    )!;
    expect(opOf(consent, "update")!.args[0]).toEqual({
      consent_basis: "consent",
      consent_source: "event_checkin",
      consent_at: new Date(NOW).toISOString(),
    });

    const label = admin.queries.find((q) => q.table === "contact_labels")!;
    expect(opOf(label, "upsert")!.args[0]).toMatchObject({ contact_id: "c-new", label_id: "lbl-1" });

    const events = admin.queries
      .filter((q) => q.table === "consent_events" && hasOp(q, "insert"))
      .map((q) => opOf(q, "insert")!.args[0] as Record<string, unknown>);
    expect(events.map((e) => [e.kind, e.source])).toEqual([
      ["opted_in", "event_signup"],
      ["confirmed", "event_signup"],
    ]);
    expect(events[0].at).toBe(new Date(NOW - 3600_000).toISOString());
    expect(events[1].at).toBe(new Date(NOW).toISOString());
    expect(events[0].evidence).toMatchObject({ ip: "203.0.113.9", formId: "event:e1" });
  });

  it("is idempotent: a second confirm of the same token writes nothing", async () => {
    const { d, admin } = deps({}, (q) => {
      if (q.table === "labels") return { data: LABEL };
      if (q.table === "contacts" && hasOp(q, "select")) return { data: { id: "c-1", first_name: "Ann", last_name: "", marketing_status: "subscribed" } };
      if (q.table === "consent_events" && hasOp(q, "select")) return { data: { id: "ev-1" } };
      return { data: null };
    });
    const r = await confirmSubscription(tokenFor(), d);
    expect(r.ok).toBe(true);
    expect(admin.queries.some((q) => hasOp(q, "insert") || hasOp(q, "update") || hasOp(q, "upsert") || hasOp(q, "delete"))).toBe(false);
  });

  it("still confirms when 0C columns are missing (consent_events is the record)", async () => {
    const { d, admin } = deps({}, (q) => {
      if (q.table === "labels") return { data: LABEL };
      if (q.table === "contacts" && hasOp(q, "insert")) return { data: { id: "c-new" } };
      if (q.table === "contacts" && hasOp(q, "update")) return { error: { message: "column consent_basis does not exist" } };
      return { data: null };
    });
    expect((await confirmSubscription(tokenFor(), d)).ok).toBe(true);
    expect(admin.queries.filter((q) => q.table === "consent_events" && hasOp(q, "insert"))).toHaveLength(2);
  });

  it("expired and tampered tokens write nothing", async () => {
    const { d, admin } = deps();
    const old = tokenFor({ requestedAt: Math.floor(NOW / 1000) - 8 * 86400 });
    expect(await confirmSubscription(old, d)).toMatchObject({ ok: false, status: "expired" });
    expect(await confirmSubscription(old.slice(0, -3) + "xyz", d)).toMatchObject({ ok: false });
    expect(await confirmSubscription("", d)).toMatchObject({ ok: false, status: "invalid" });
    expect(admin.queries).toHaveLength(0);
  });

  it("a list closed since sign-up is list_unavailable", async () => {
    const { d } = deps({}, () => ({ data: null }));
    expect(await confirmSubscription(tokenFor(), d)).toMatchObject({ ok: false, status: "list_unavailable" });
  });
});

describe("optInFromPublicForm", () => {
  it("unticked is a no-op", async () => {
    const { d, send } = deps();
    expect(await optInFromPublicForm({ keepMeUpdated: false, email: "a@example.com", firstName: "A" }, ctx, d)).toEqual({ status: "skipped" });
    expect(send).not.toHaveBeenCalled();
  });
  it("ticked sends the double opt-in for the main list, source form_opt_in", async () => {
    const { d, send, admin } = deps();
    expect(
      await optInFromPublicForm({ keepMeUpdated: true, email: "a@example.com", firstName: "A", sourceRef: "form:f1" }, ctx, d)
    ).toEqual({ status: "pending_confirmation" });
    expect(send).toHaveBeenCalledTimes(1);
    expect(opOf(admin.queries[0], "eq")!.args).toEqual(["slug", "ffsa-family"]);
  });
  it("reports failure instead of throwing", async () => {
    const { d } = deps({ admin: () => { throw new Error("db down"); } });
    expect(await optInFromPublicForm({ keepMeUpdated: true, email: "a@example.com", firstName: "A" }, ctx, d)).toEqual({
      status: "failed",
      error: "unavailable",
    });
  });
});
