import { beforeEach, describe, expect, it, vi } from "vitest";

// S1: route-level tests for the two new Comms endpoints. Mocks only.
const auth = vi.hoisted(() => ({ user: { id: "u1" } as { id: string } | null, comms: true, contacts: false, send: true }));
vi.mock("@/lib/api-auth", () => ({
  getAuthedUser: async () => auth.user,
  canManageComms: async (_c: unknown, _u: string, perms?: string[]) => (perms ? auth.send : auth.comms),
  canViewContacts: async () => auth.contacts,
  COMMS_SEND_PERMS: ["communications.send_emails"],
}));

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  campaign: null as Row | null,
  campaignSelects: [] as string[],
  dailyCapMissing: false,
  counts: {} as Record<string, number>,
}));

function builder(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  let head = false;
  let selectsCap = false;
  const rows = () => (db.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q: any = {};
  q.select = (cols: unknown, opts?: { head?: boolean }) => {
    head = Boolean(opts?.head);
    if (table === "campaigns" && typeof cols === "string") {
      db.campaignSelects.push(cols);
      if (cols.includes("daily_send_cap")) selectsCap = true;
    }
    return q;
  };
  q.eq = (col: string, val: unknown) => (filters.push((r) => r[col] === val), q);
  q.in = (col: string, vals: unknown[]) => (filters.push((r) => vals.includes(r[col])), q);
  q.is = (col: string, val: unknown) => (filters.push((r) => (r[col] ?? null) === val), q);
  q.not = () => q;
  q.gte = () => q;
  q.lt = () => q;
  q.order = () => q;
  q.range = async (from: number, to: number) => ({ data: rows().slice(from, to + 1), error: null });
  q.maybeSingle = async () => {
    if (table === "campaigns") {
      if (db.dailyCapMissing && selectsCap) return { data: null, error: { code: "42703", message: "column campaigns.daily_send_cap does not exist" } };
      return { data: db.campaign, error: null };
    }
    return { data: rows()[0] ?? null, error: null };
  };
  q.then = (resolve: (v: unknown) => unknown) => resolve(head ? { count: db.counts[table] ?? rows().length, error: null } : { data: rows(), error: null });
  return q;
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: (t: string) => builder(t) }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from: (t: string) => builder(t) }) }));

import { POST as previewPOST } from "@/app/api/communications/segments/preview/route";
import { GET as preflightGET } from "@/app/api/campaigns/[id]/preflight/route";

const FAM = "11111111-1111-4111-8111-111111111111";
const CID = "44444444-4444-4444-8444-444444444444";

beforeEach(() => {
  auth.user = { id: "u1" };
  auth.comms = true;
  auth.contacts = false;
  auth.send = true;
  db.dailyCapMissing = false;
  db.campaignSelects = [];
  db.tables = {
    contacts: [
      { id: "a", first_name: "A", last_name: "M", email: "a@x.com", email_normalized: "a@x.com", marketing_status: "subscribed", status: "active", city: null, country: null },
      { id: "b", first_name: "B", last_name: "N", email: "b@x.com", email_normalized: "b@x.com", marketing_status: "subscribed", status: "active", city: null, country: null },
      { id: "p", first_name: "P", last_name: "O", email: "p@x.com", email_normalized: "p@x.com", marketing_status: "pending", status: "active", city: null, country: null },
    ],
    contact_labels: [
      { label_id: FAM, contact_id: "a", added_via: "staff" },
      { label_id: FAM, contact_id: "b", added_via: "staff" },
      { label_id: FAM, contact_id: "p", added_via: "staff" },
    ],
    contact_list_members: [],
    unsubscribes: [{ id: "u-1", contact_id: "b", label_id: FAM, source: "preferences_page" }],
    email_suppressions: [],
    comms_interest_pages: [],
    campaign_contacts: [],
  };
  db.counts = { v_campaign_audience: 8, campaign_recipients: 0, campaign_contacts: 0 };
  db.campaign = {
    id: CID, status: "draft", subject: "Hi", preview_text: null, sending_identity_id: "i1",
    sending_identities: { from_email: "news@ffsahub.com", from_name: "FFSA", reply_to: "hello@ffsahub.com", is_active: true, sending_domains: { domain: "ffsahub.com", spf_ok: true, dkim_ok: true, dmarc_ok: true, last_checked_at: "2026-12-22T00:00:00Z" } },
    campaign_labels: [{ label_id: FAM }],
  };
  vi.stubEnv("UNSUBSCRIBE_TOKEN_SECRET", "test-secret");
  vi.stubEnv("COMMS_RESEND_TRACKING_CONFIRMED_OFF", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const post = (body: unknown) => new Request("https://hub.test/api/communications/segments/preview", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("POST /api/communications/segments/preview (route)", () => {
  it("401 signed out", async () => {
    auth.user = null;
    expect((await previewPOST(post({ labelIds: [FAM] }))).status).toBe(401);
  });

  it("403 without comms or contacts access; contacts viewers allowed", async () => {
    auth.comms = false;
    expect((await previewPOST(post({ labelIds: [FAM] }))).status).toBe(403);
    auth.contacts = true;
    expect((await previewPOST(post({ labelIds: [FAM] }))).status).toBe(200);
  });

  it("400 on invalid JSON and invalid rules", async () => {
    const bad = new Request("https://hub.test/api/communications/segments/preview", { method: "POST", body: "{" });
    expect((await previewPOST(bad)).status).toBe(400);
    const res = await previewPOST(post({ labelIds: ["bad"] }));
    expect(res.status).toBe(400);
    expect((await res.json()).fieldErrors.rules).toBeTruthy();
    expect((await previewPOST(post({ labelIds: [FAM], sampleSize: 500 }))).status).toBe(400);
  });

  it("excludes per-label unsubscribes and non-subscribed contacts from the count and sample", async () => {
    const res = await previewPOST(post({ labelIds: [FAM] }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body).toMatchObject({ count: 1, matchedCount: 3, excludedByConsentCount: 2, excludedByConsent: { unsubscribed_label: 1, not_subscribed: 1 } });
    expect(body.sampleContacts).toEqual([{ id: "a", firstName: "A", lastName: "M", email: "a@x.com" }]);
  });
});

const preflight = (id = CID) => preflightGET(new Request("https://hub.test/api/campaigns/" + id + "/preflight"), { params: Promise.resolve({ id }) });

describe("GET /api/campaigns/[id]/preflight (route)", () => {
  it("401 / 403 / 404", async () => {
    auth.user = null;
    expect((await preflight()).status).toBe(401);
    auth.user = { id: "u1" };
    auth.send = false;
    expect((await preflight()).status).toBe(403);
    auth.send = true;
    expect((await preflight("nope")).status).toBe(404);
    db.campaign = null;
    expect((await preflight()).status).toBe(404);
  });

  it("returns the checklist, tracking off, and does not select body_source or embed picks", async () => {
    db.counts.campaign_contacts = 1500;
    const res = await preflight();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.campaignId).toBe(CID);
    expect(body.checks.map((c: { id: string }) => c.id)).toEqual(["sender", "audience_consent", "unsubscribe", "daily_send_cap", "sending_domain", "resend_tracking"]);
    expect(body.tracking).toMatchObject({ openTracking: false, clickTracking: false, confirmedOff: false });
    expect(body.checks.find((c: { id: string }) => c.id === "audience_consent").status).toBe("pass");
    expect(db.campaignSelects.length).toBeGreaterThan(0);
    for (const sel of db.campaignSelects) {
      expect(sel).not.toContain("body_source");
      expect(sel).not.toContain("campaign_contacts");
    }
  });

  it("unsubscribe copy never shows the env var name", async () => {
    vi.stubEnv("UNSUBSCRIBE_TOKEN_SECRET", "");
    const body = await (await preflight()).json();
    const check = body.checks.find((c: { id: string }) => c.id === "unsubscribe");
    expect(check.status).toBe("fail");
    expect(check.message).not.toContain("UNSUBSCRIBE_TOKEN_SECRET");
    expect(body.canSend).toBe(false);
  });

  it("falls back to no cap when daily_send_cap is missing (42703)", async () => {
    db.dailyCapMissing = true;
    const res = await preflight();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.checks.find((c: { id: string }) => c.id === "daily_send_cap").details.capConfigured).toBe(false);
  });
});
