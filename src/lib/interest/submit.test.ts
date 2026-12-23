import { beforeEach, describe, expect, it, vi } from "vitest";

// rate-limit.ts imports the service-role client; these tests never reach it.
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { throw new Error("no db in unit tests"); } }));
import { submitInterest, INTEREST_SUBMIT_LIMITS, pageState } from "./submit";
import { FakeContacts, FakeStore, makePage } from "./test-fakes";
import { interestAddedVia } from "./data";
import { InMemoryRateLimiter } from "@/lib/rate-limit";
import type { InterestFormDefinition } from "./contracts";

const NOW = Date.parse("2026-12-10T08:00:00.000Z");
let store: FakeStore;
let contacts: FakeContacts;
let limiter: InMemoryRateLimiter;
const logs: string[] = [];

const deps = () => ({ store, contacts, limiter, now: () => NOW, log: (m: string) => logs.push(m) });
const ctx = (over: Partial<{ ip: string; src: string | null }> = {}) => ({
  ip: over.ip ?? "1.2.3.4",
  userAgent: "test-agent",
  src: over.src ?? null,
});
const good = (over: Record<string, unknown> = {}) => ({ firstName: "Thandi", lastName: "Mokoena", email: "thandi@example.test", ...over });

beforeEach(() => {
  store = new FakeStore();
  contacts = new FakeContacts();
  limiter = new InMemoryRateLimiter(() => NOW);
  logs.length = 0;
  store.pages.push(makePage());
});

describe("submitInterest: happy path and consent", () => {
  it("unticked: saved, labelled, NO consent event, new contact created 'pending'", async () => {
    const r = await submitInterest("outreach-2027", good(), ctx(), deps());
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ ok: true, status: "signed_up", keepUpdated: false, signedUpAt: "2026-12-10T08:00:00.000Z" });
    expect(contacts.call("upsertContact")!.args[0]).toMatchObject({ newMarketingStatus: "pending", email: "thandi@example.test" });
    expect(contacts.ops()).toContain("addLabel");
    expect(contacts.call("addLabel")!.args).toEqual(["contact-1", "label-topic", "outreach-2027"]);
    expect(contacts.ops()).not.toContain("recordTopicOptIn");
    expect(contacts.ops()).not.toContain("liftTopicOptOut");
    expect(store.signups[0]).toMatchObject({ keepUpdated: false, consentText: null });
  });

  it("keepUpdated absent is the same as unticked (the tick is optional)", async () => {
    const r = await submitInterest("outreach-2027", good({ keepUpdated: undefined }), ctx(), deps());
    expect(r.status).toBe(201);
    expect(store.signups[0].keepUpdated).toBe(false);
  });

  it("ticked: topic-only consent event with the page label and wording, opt-out lifted before the label", async () => {
    const r = await submitInterest("outreach-2027", good({ keepUpdated: true }), ctx({ src: "qr-gate" }), deps());
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ keepUpdated: true });
    expect(contacts.call("upsertContact")!.args[0]).toMatchObject({ newMarketingStatus: "subscribed" });
    const ops = contacts.ops();
    // topic opt-out lifted BEFORE the label; the consent event after label + sign-up
    expect(ops.indexOf("liftTopicOptOut")).toBeLessThan(ops.indexOf("addLabel"));
    expect(ops.indexOf("addLabel")).toBeLessThan(ops.indexOf("recordTopicOptIn"));
    const [cid, c] = contacts.call("recordTopicOptIn")!.args as [string, { labelId: string; consentText: string; source: string }];
    expect(cid).toBe("contact-1");
    expect(c).toMatchObject({ labelId: "label-topic", consentText: "Keep me updated about this", source: "qr-gate" });
    expect(store.signups[0]).toMatchObject({ keepUpdated: true, consentText: "Keep me updated about this" });
  });

  it("ticked but suppressed: nothing lifted, no consent event, still labelled and saved", async () => {
    contacts.existing.set("thandi@example.test", "contact-x");
    contacts.suppressed.add("contact-x");
    const r = await submitInterest("outreach-2027", good({ keepUpdated: true }), ctx(), deps());
    expect(r.status).toBe(201);
    expect(contacts.ops()).toEqual(["upsertContact", "consentBlock", "addLabel"]);
    expect(store.signups[0].keepUpdated).toBe(true);
  });

  it("suppressed + tick: no allow row is attempted either", async () => {
    contacts.existing.set("thandi@example.test", "contact-x");
    contacts.suppressed.add("contact-x");
    await submitInterest("outreach-2027", good({ keepUpdated: true }), ctx(), deps());
    expect(contacts.ops()).not.toContain("grantTopicOnly");
    expect(contacts.ops()).not.toContain("recordTopicOptIn");
  });

  it("ticked after a GLOBAL unsubscribe: label → sign-up → allow row (design D), in that order, nothing else changed", async () => {
    contacts.existing.set("thandi@example.test", "contact-g");
    contacts.globalUnsub.add("contact-g");
    const order: string[] = [];
    const origInsert = store.insertSignup.bind(store);
    store.insertSignup = async (row) => (order.push("signup"), origInsert(row));
    const origAdd = contacts.addLabel.bind(contacts);
    contacts.addLabel = async (...a) => (order.push("label"), origAdd(...a));
    const origGrant = contacts.grantTopicOnly.bind(contacts);
    contacts.grantTopicOnly = async (...a) => (order.push("grant"), origGrant(...a));
    const r = await submitInterest("outreach-2027", good({ keepUpdated: true }), ctx(), deps());
    expect(r.status).toBe(201);
    expect(order).toEqual(["label", "signup", "grant"]);
    // no marketing_status promote, no lift, no second (applied:false) event
    expect(contacts.ops()).toEqual(["upsertContact", "consentBlock", "addLabel", "grantTopicOnly"]);
    expect(contacts.ops()).not.toContain("liftTopicOptOut");
    expect(contacts.ops()).not.toContain("promoteInterestPending");
    expect(contacts.ops()).not.toContain("recordTopicOptIn");
    expect(store.signups[0]).toMatchObject({ keepUpdated: true, consentText: "Keep me updated about this" });
  });

  it("global unsubscribe + tick when contact_topic_optins is missing (511 not applied): stays excluded, applied:false", async () => {
    contacts.existing.set("thandi@example.test", "contact-g");
    contacts.globalUnsub.add("contact-g");
    contacts.grant = "unavailable";
    const r = await submitInterest("outreach-2027", good({ keepUpdated: true }), ctx(), deps());
    expect(r.status).toBe(201);
    expect(contacts.ops()).toEqual(["upsertContact", "consentBlock", "addLabel", "grantTopicOnly", "recordTopicOptIn"]);
    expect(contacts.call("recordTopicOptIn")!.args[2]).toEqual({ applied: false, reason: "topic_optins_unavailable" });
    expect(logs.some((l) => l.includes("contact_topic_optins missing"))).toBe(true);
  });

  it("global unsubscribe + tick but not eligible (e.g. pending/bounced status): applied:false, global_unsubscribe", async () => {
    contacts.existing.set("thandi@example.test", "contact-g");
    contacts.globalUnsub.add("contact-g");
    contacts.grant = "not_eligible";
    await submitInterest("outreach-2027", good({ keepUpdated: true }), ctx(), deps());
    expect(contacts.call("recordTopicOptIn")!.args[2]).toEqual({ applied: false, reason: "global_unsubscribe" });
  });

  it("repeat tick by a globally unsubscribed contact: label, sign-up upgrade, then the allow row", async () => {
    contacts.existing.set("thandi@example.test", "contact-g");
    await submitInterest("outreach-2027", good(), ctx(), deps()); // unticked first
    contacts.globalUnsub.add("contact-g");
    contacts.calls.length = 0;
    const r = await submitInterest("outreach-2027", good({ keepUpdated: true }), ctx(), deps());
    expect(r.body).toMatchObject({ status: "already_signed_up", keepUpdated: true });
    expect(contacts.ops()).toEqual(["upsertContact", "consentBlock", "addLabel", "grantTopicOnly"]);
    expect(store.signups[0].keepUpdated).toBe(true);
  });

  it("added_via uses the slug form interest:<slug>", async () => {
    await submitInterest("outreach-2027", good(), ctx(), deps());
    expect(contacts.call("addLabel")!.args[2]).toBe("outreach-2027");
    expect(interestAddedVia("outreach-2027")).toBe("interest:outreach-2027");
    expect(contacts.call("upsertContact")!.args[0]).toMatchObject({ source: "interest:outreach-2027" });
  });

  it("ticked after a TOPIC unsubscribe: lifts only that topic, then labels, event applied:true", async () => {
    contacts.existing.set("thandi@example.test", "contact-t");
    await submitInterest("outreach-2027", good({ keepUpdated: true }), ctx(), deps());
    expect(contacts.ops()).toEqual([
      "upsertContact",
      "consentBlock",
      "liftTopicOptOut",
      "promoteInterestPending",
      "addLabel",
      "recordTopicOptIn",
    ]);
    expect((contacts.call("liftTopicOptOut")!.args[1] as { labelId: string }).labelId).toBe("label-topic");
    expect(contacts.call("recordTopicOptIn")!.args[2]).toEqual({ applied: true });
  });

  it("unticked existing contact: label only, marketing_status untouched", async () => {
    contacts.existing.set("thandi@example.test", "contact-e");
    await submitInterest("outreach-2027", good(), ctx(), deps());
    expect(contacts.ops()).toEqual(["upsertContact", "addLabel"]);
  });

  it("records the ?src= tag, preferring the query over the body", async () => {
    await submitInterest("outreach-2027", good({ src: "body-tag" }), ctx({ src: "flyer-june" }), deps());
    expect(store.signups[0].source).toBe("flyer-june");
    await submitInterest("outreach-2027", good({ email: "b@example.test", src: "  body\u0007tag " }), ctx({ ip: "9.9.9.9" }), deps());
    expect(store.signups[1].source).toBe("bodytag");
  });

  it("sends no email: no send dependency exists and none is called", async () => {
    // SubmitDeps has no email sender; this pins that the flow only touches the store and contacts.
    await submitInterest("outreach-2027", good({ keepUpdated: true }), ctx(), deps());
    expect(new Set(contacts.ops())).toEqual(
      new Set(["upsertContact", "consentBlock", "liftTopicOptOut", "promoteInterestPending", "recordTopicOptIn", "addLabel"])
    );
  });
});

describe("submitInterest: duplicates", () => {
  it("same email twice returns already_signed_up with the FIRST date", async () => {
    await submitInterest("outreach-2027", good(), ctx(), deps());
    store.clock = () => "2026-12-11T09:00:00.000Z";
    const r = await submitInterest("outreach-2027", good({ firstName: "T" }), ctx(), deps());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, status: "already_signed_up", signedUpAt: "2026-12-10T08:00:00.000Z" });
    expect(store.signups).toHaveLength(1);
  });

  it("ticking on a repeat upgrades consent; unticking on a repeat never withdraws it", async () => {
    await submitInterest("outreach-2027", good(), ctx(), deps());
    const up = await submitInterest("outreach-2027", good({ keepUpdated: true }), ctx(), deps());
    expect(up.body).toMatchObject({ status: "already_signed_up", keepUpdated: true });
    expect(store.signups[0].keepUpdated).toBe(true);
    expect(contacts.ops()).toContain("recordTopicOptIn");
    const down = await submitInterest("outreach-2027", good({ keepUpdated: false }), ctx(), deps());
    expect(down.body).toMatchObject({ keepUpdated: true });
    expect(store.signups[0].keepUpdated).toBe(true);
  });
});

describe("submitInterest: guards", () => {
  it("honeypot: answers like a success and writes nothing", async () => {
    const r = await submitInterest("outreach-2027", good({ website: "http://spam" }), ctx(), deps());
    expect(r.status).toBe(201);
    expect(contacts.calls).toHaveLength(0);
    expect(store.signups).toHaveLength(0);
  });

  it("rate limits per IP", async () => {
    let last;
    for (let i = 0; i <= INTEREST_SUBMIT_LIMITS.ip.limit; i++) {
      last = await submitInterest("outreach-2027", good({ email: `p${i}@example.test` }), ctx(), deps());
    }
    expect(last!.status).toBe(429);
    expect(last!.body).toMatchObject({ ok: false, error: "rate_limited" });
    expect((last!.body as { retryAfter: number }).retryAfter).toBeGreaterThan(0);
  });

  it("rate limits per email across IPs", async () => {
    let last;
    for (let i = 0; i <= INTEREST_SUBMIT_LIMITS.identity.limit; i++) {
      last = await submitInterest("outreach-2027", good(), ctx({ ip: `10.0.0.${i}` }), deps());
    }
    expect(last!.status).toBe(429);
  });

  it("closed by staff → 410 with the page's closed message, nothing written", async () => {
    store.pages[0].isClosed = true;
    const r = await submitInterest("outreach-2027", good(), ctx(), deps());
    expect(r.status).toBe(410);
    expect(r.body).toMatchObject({ error: "closed", message: "This sign-up is closed. Thank you for your interest." });
    expect(contacts.calls).toHaveLength(0);
  });

  it("past closes_at → 410", async () => {
    store.pages[0].closesAt = "2026-12-10T07:59:59.000Z";
    expect((await submitInterest("outreach-2027", good(), ctx(), deps())).status).toBe(410);
  });

  it("not yet open, or unknown slug → 404 not available", async () => {
    store.pages[0].opensAt = "2026-12-11T00:00:00.000Z";
    expect((await submitInterest("outreach-2027", good(), ctx(), deps())).status).toBe(404);
    expect((await submitInterest("nope", good(), ctx(), deps())).status).toBe(404);
  });

  it("validation: missing first name, bad email → 400 with field errors", async () => {
    const r = await submitInterest("outreach-2027", { firstName: " ", email: "not-an-email" }, ctx(), deps());
    expect(r.status).toBe(400);
    expect((r.body as { fieldErrors: Record<string, string> }).fieldErrors).toMatchObject({
      firstName: expect.any(String),
      email: expect.any(String),
    });
    expect(contacts.calls).toHaveLength(0);
  });

  it("validates custom questions against the page form", async () => {
    const form: InterestFormDefinition = structuredClone(store.pages[0].formDefinition);
    form.fields.phone = { show: true, required: false };
    form.questions = [
      { id: "church", type: "text", label: "Church?", required: true },
      { id: "area", type: "single_choice", label: "Area", required: false, options: [{ value: "short", label: "Short" }, { value: "long", label: "Long" }] },
      { id: "kids", type: "yes_no", label: "Kids?", required: false },
    ];
    store.pages[0].formDefinition = form;
    const bad = await submitInterest("outreach-2027", good({ answers: { area: "mars", kids: "yes" } }), ctx(), deps());
    expect(bad.status).toBe(400);
    expect(Object.keys((bad.body as { fieldErrors: object }).fieldErrors).sort()).toEqual(["answers.area", "answers.church", "answers.kids"]);
    const ok = await submitInterest(
      "outreach-2027",
      good({ phone: "+27 82 123 4567", answers: { church: "Missio", area: "long", kids: false, extra: "dropped" } }),
      ctx(),
      deps()
    );
    expect(ok.status).toBe(201);
    expect(store.signups[0].answers).toEqual({ church: "Missio", area: "long", kids: false });
  });

  it("a contact failure is a 500, never a half-saved sign-up", async () => {
    contacts.failUpsert = true;
    const r = await submitInterest("outreach-2027", good(), ctx(), deps());
    expect(r.status).toBe(500);
    expect(store.signups).toHaveLength(0);
  });
});

describe("pageState", () => {
  it("is_closed wins over dates; closes_at is exclusive", () => {
    expect(pageState({ isClosed: true, opensAt: null, closesAt: null }, NOW)).toBe("closed");
    expect(pageState({ isClosed: false, opensAt: null, closesAt: new Date(NOW).toISOString() }, NOW)).toBe("closed");
    expect(pageState({ isClosed: false, opensAt: new Date(NOW + 1).toISOString(), closesAt: null }, NOW)).toBe("not_open_yet");
    expect(pageState({ isClosed: false, opensAt: new Date(NOW).toISOString(), closesAt: null }, NOW)).toBe("open");
  });
});
