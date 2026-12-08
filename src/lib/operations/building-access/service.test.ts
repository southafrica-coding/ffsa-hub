import { describe, expect, it } from "vitest";
import { demoSeed, demoViewer } from "./demo";
import { DemoStore } from "./demo-store";
import { alarmControlFor, createMockOlarmClient, getOlarmClient } from "./olarm";
import * as svc from "./service";
import type { DemoPersona } from "./types";

const ENV = { NODE_ENV: "development" };
const fresh = (persona: DemoPersona = "admin") => new DemoStore(demoSeed(persona), () => new Date("2026-12-07T19:00:00Z"), ENV);

describe("sponsor request", () => {
  it("blocks a full group before any row is made", async () => {
    const store = fresh("sponsor");
    const before = store.state.members.length;
    // Missio Men is cap-exempt; the example new group (default cap 3) is full.
    const r = await svc.createRequest(store, demoViewer("sponsor"), { group_id: "demo-g-helpers", full_name: "New Person", reason: "Help" });
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(store.state.members.length).toBe(before);
    const exempt = await svc.createRequest(store, demoViewer("sponsor"), { group_id: "demo-g-missio-men", full_name: "New Person", reason: "Help" });
    expect(exempt.ok).toBe(true);
  });

  it("a sponsored request is pending and raises a Slack event; core is auto-approved", async () => {
    const store = fresh("admin");
    const r = await svc.createRequest(store, demoViewer("admin"), { group_id: "demo-g-missio-women", full_name: "Casey Fake", reason: "Thursday", email: "c@example.test" });
    expect(r.ok && r.events[0].type).toBe("request_created");
    const r2 = await svc.createRequest(store, demoViewer("admin"), { group_id: "demo-g-ops", full_name: "Core Fake", reason: "OPS" });
    expect(r2.ok).toBe(true);
    expect(store.state.members.find((m) => m.fullName === "Core Fake")?.status).toBe("approved");
  });

  it("seasonal groups need an end date; non-leaders can't sponsor", async () => {
    const store = fresh("admin");
    expect(await svc.createRequest(store, demoViewer("admin"), { group_id: "demo-g-schools", full_name: "S", reason: "r" })).toMatchObject({ ok: false, status: 400 });
    expect(await svc.createRequest(store, demoViewer("member"), { group_id: "demo-g-missio-women", full_name: "S", reason: "r" })).toMatchObject({ ok: false, status: 403 });
  });
});

describe("S1: no self-nomination; core groups are admins only", () => {
  it("a sponsor can't put themselves forward, and leaders can't add to core groups", async () => {
    const store = fresh("sponsor");
    const sponsor = demoViewer("sponsor");
    expect(
      await svc.createRequest(store, sponsor, { group_id: "demo-g-schools", user_id: sponsor.userId, full_name: "Me", reason: "r", season_end: "2027-01-31" })
    ).toMatchObject({ ok: false, status: 403 });
    expect(await svc.createRequest(store, sponsor, { group_id: "demo-g-lt", full_name: "Someone", reason: "r" })).toMatchObject({ ok: false, status: 403 });
    const admin = demoViewer("admin");
    expect(await svc.createRequest(fresh(), admin, { group_id: "demo-g-ops", user_id: admin.userId, full_name: "Me", reason: "r" })).toMatchObject({
      ok: false,
      status: 403,
    });
  });

  it("the demo store refuses a self-sponsored row even if the service is bypassed", async () => {
    const store = fresh();
    const r = await store.insertMember({
      groupId: "demo-g-missio-women",
      userId: "demo-u-x",
      requestType: "sponsored",
      sponsorId: "demo-u-x",
      fullName: "X",
      email: null,
      phone: null,
      sponsorName: "X",
      reason: "r",
      seasonEnd: null,
      status: "pending",
      decidedAt: null,
      decidedByName: null,
    });
    expect(r).toMatchObject({ ok: false, code: "denied" });
  });
});

describe("linking a Hub account (B1)", () => {
  it("admins link unlinked, unstamped rows; never to themselves; frozen once stamped", async () => {
    const store = fresh();
    const admin = demoViewer("admin");
    expect(await svc.sign(store, admin, "demo-m-9", { signer_name: "M", typed_signature: "M", agreed: true }, null)).toMatchObject({ status: 409 });
    expect(await svc.linkUser(store, demoViewer("sponsor"), "demo-m-9", "morgan@example.test")).toMatchObject({ status: 403 });
    expect(await svc.linkUser(store, admin, "demo-m-9", "not-an-email")).toMatchObject({ status: 400 });
    expect((await svc.linkUser(store, admin, "demo-m-9", "morgan@example.test")).ok).toBe(true);
    const linked = store.state.members.find((m) => m.id === "demo-m-9")!;
    expect(linked.userId).toMatch(/^demo-u-/);
    expect(await svc.linkUser(store, admin, "demo-m-9", "other@example.test")).toMatchObject({ status: 409 });
    // The store mirrors 486: a stamped or linked row can't be relinked, even bypassing the service.
    expect(await store.linkUser("demo-m-3", "demo-u-admin", admin)).toMatchObject({ ok: false });
  });
});

describe("decisions", () => {
  it("nobody decides a request they sponsored", async () => {
    const store = fresh();
    const admin = demoViewer("admin");
    const r = await svc.createRequest(store, admin, { group_id: "demo-g-missio-women", full_name: "Casey Fake", reason: "Thursday" });
    const id = r.ok ? r.id! : "";
    expect(await svc.decide(store, admin, id, "approved")).toMatchObject({ ok: false, status: 403 });
    expect((await svc.decide(store, demoViewer("enroller"), id, "approved")).ok).toBe(true);
  });

  it("only admins decide, and the first decision wins", async () => {
    const store = fresh();
    expect(await svc.decide(store, demoViewer("sponsor"), "demo-m-6", "approved")).toMatchObject({ ok: false, status: 403 });
    expect((await svc.decide(store, demoViewer("admin"), "demo-m-6", "declined")).ok).toBe(true);
    expect(await svc.decide(store, demoViewer("admin"), "demo-m-6", "approved")).toMatchObject({ ok: false, status: 409 });
  });
});

describe("onboarding switches the alarm on only after all three", () => {
  it("sign → walkthrough → face makes the person active", async () => {
    const store = fresh();
    const admin = demoViewer("admin");
    const id = "demo-m-7"; // approved, nothing done
    expect(await svc.sign(store, admin, id, { signer_name: "Robin", typed_signature: "Robin Testcase", agreed: false }, null)).toMatchObject({ status: 400 });
    expect((await svc.sign(store, admin, id, { signer_name: "Robin", typed_signature: "Robin Testcase", agreed: true }, null)).ok).toBe(true);
    // r6: only sign-off holders: a member and a key-less admin are refused.
    expect(await svc.tickWalkthrough(store, demoViewer("member"), id)).toMatchObject({ ok: false, status: 403 });
    expect(await svc.tickWalkthrough(store, admin, id)).toMatchObject({ ok: false, status: 403 });
    expect((await svc.tickWalkthrough(store, demoViewer("gideon"), id)).ok).toBe(true);
    expect(store.state.members.find((m) => m.id === id)?.status).toBe("approved");
    expect(await svc.markFace(store, demoViewer("member"), id)).toMatchObject({ ok: false, status: 403 });
    // S2: an access admin who isn't the face enroller can't.
    expect(await svc.markFace(store, admin, id)).toMatchObject({ ok: false, status: 403 });
    expect((await svc.markFace(store, demoViewer("enroller"), id)).ok).toBe(true);
    const row = store.state.members.find((m) => m.id === id)!;
    expect(row.status).toBe("active");
    expect(row.walkthroughById).toBe(demoViewer("gideon").userId);
    expect(row.faceEnrolledById).toBe(demoViewer("enroller").userId);
  });
});

describe("r6 walkthrough sign-off", () => {
  it("the demo store refuses a non-holder even if the service is bypassed", async () => {
    const store = fresh();
    expect((await store.tickWalkthrough("demo-m-3", demoViewer("member"))).ok).toBe(false);
    expect((await store.tickWalkthrough("demo-m-3", demoViewer("admin"))).ok).toBe(false);
    expect(store.state.members.find((m) => m.id === "demo-m-3")?.walkthroughAt).toBeNull();
  });

  it("a holder signs off their own walkthrough and it counts", async () => {
    const store = fresh();
    const he = demoViewer("enroller");
    // A fresh approved, signed row for H E himself.
    const r = await store.insertMember({
      groupId: "demo-g-tosca", userId: he.userId, requestType: "sponsored", sponsorId: "demo-u-admin", fullName: "Demo Enroller",
      email: null, phone: null, sponsorName: "Demo Admin", reason: "r", seasonEnd: null, status: "approved", decidedAt: null, decidedByName: null,
    });
    if (!r.ok || !r.id) throw new Error("insert failed");
    const id = r.id;
    await store.sign(id, { signerName: "H E", typedSignature: "H E", version: "v", ip: null });
    expect((await svc.tickWalkthrough(store, he, id)).ok).toBe(true);
    expect((await svc.markFace(store, demoViewer("gideon"), id)).ok).toBe(true);
    const row = store.state.members.find((m) => m.id === id)!;
    expect(row).toMatchObject({ walkthroughById: he.userId, status: "active", personHoldsWalkthroughSignoff: true });
  });
});

describe("alarm (mock Olarm)", () => {
  it("refuses and logs anyone not fully onboarded", async () => {
    const store = fresh();
    const outsider = { ...demoViewer("member"), userId: "nobody", name: "Nobody" };
    const r = await svc.alarmAction(store, outsider, createMockOlarmClient(), { command: "arm", area: 1 });
    expect(r).toMatchObject({ ok: false, status: 403 });
    expect(store.state.alarmLog[0]).toMatchObject({ actorName: "Nobody", result: "refused", mock: true });
  });

  it("logs unknown commands, unknown areas and unconfirmed disarms as refusals", async () => {
    const store = fresh();
    const v = demoViewer("member");
    const olarm = createMockOlarmClient({ 1: "armed" });
    expect(await svc.alarmAction(store, v, olarm, { command: "open", area: 1 })).toMatchObject({ ok: false, status: 400 });
    expect(store.state.alarmLog[0]).toMatchObject({ command: "unknown", result: "refused", detail: "Unknown command" });
    expect(await svc.alarmAction(store, v, olarm, { command: "arm", area: 99 })).toMatchObject({ ok: false, status: 400 });
    expect(store.state.alarmLog[0]).toMatchObject({ command: "arm", area: 0, result: "refused" });
    expect(await svc.alarmAction(store, v, olarm, { command: "disarm", area: 1 })).toMatchObject({ ok: false, status: 400 });
    expect(store.state.alarmLog[0]).toMatchObject({ command: "disarm", result: "refused", detail: "Disarm not confirmed" });
    expect(store.state.alarmLog.filter((l) => l.result === "ok" && l.id.startsWith("demo-l-") && l.at > "2026-12-07T18:00:00Z")).toHaveLength(0);
  });

  it("a log that fails to save is surfaced, never swallowed", async () => {
    const store = fresh();
    store.logAlarm = async () => ({ ok: false, error: "boom" });
    const v = demoViewer("member");
    const ok = await svc.alarmAction(store, v, createMockOlarmClient(), { command: "arm", area: 1 });
    expect(ok).toMatchObject({ ok: false, status: 500 });
    const refused = await svc.alarmAction(store, { ...v, userId: "nobody" }, createMockOlarmClient(), { command: "arm", area: 1 });
    expect(refused.ok === false && refused.error).toMatch(/couldn't be logged/);
  });

  it("S5: on production the alarm is off unless OPS_ACCESS_ALARM_ENABLED, and the mock never answers there", async () => {
    expect(alarmControlFor({ VERCEL_ENV: "production" })).toBe("off");
    expect(getOlarmClient({}, { VERCEL_ENV: "production" })).toBeNull();
    expect(alarmControlFor({ VERCEL_ENV: "production", OPS_ACCESS_ALARM_ENABLED: "1" })).toBe("live");
    const prodClient = getOlarmClient({}, { VERCEL_ENV: "production", OPS_ACCESS_ALARM_ENABLED: "1" })!;
    expect(prodClient.mock).toBe(false);
    expect(await prodClient.action("arm", 1)).toMatchObject({ ok: false });
    expect(alarmControlFor({ VERCEL_ENV: "preview" })).toBe("mock");
    expect(getOlarmClient({}, { VERCEL_ENV: "preview" })!.mock).toBe(true);

    const store = fresh();
    const v = demoViewer("member");
    const off = await svc.alarmAction(store, v, getOlarmClient({}, { VERCEL_ENV: "production" }), { command: "arm", area: 1 });
    expect(off).toMatchObject({ ok: false, status: 503 });
    expect(store.state.alarmLog[0]).toMatchObject({ result: "refused" });
    const notConnected = await svc.alarmAction(store, v, prodClient, { command: "arm", area: 1 });
    expect(notConnected).toMatchObject({ ok: false, status: 502 });
    expect(store.state.alarmLog[0]).toMatchObject({ result: "error" });
    expect(store.state.alarmLog.some((l) => l.result === "ok" && l.at > "2026-12-07T18:00:00Z")).toBe(false);
  });

  it("needs a confirm to disarm, then logs it", async () => {
    const store = fresh();
    const v = demoViewer("member");
    const olarm = createMockOlarmClient({ 1: "armed" });
    expect(await svc.alarmAction(store, v, olarm, { command: "disarm", area: 1 })).toMatchObject({ ok: false, status: 400 });
    expect((await svc.alarmAction(store, v, olarm, { command: "disarm", area: 1, confirm: true })).ok).toBe(true);
    expect(store.state.areas[0].state).toBe("disarmed");
    expect(store.state.alarmLog[0]).toMatchObject({ command: "disarm", result: "ok", actorName: v.name });
  });

  it("a removed person loses the alarm at once", async () => {
    const store = fresh();
    expect((await svc.revoke(store, demoViewer("admin"), "demo-m-2", "failed_lockup")).ok).toBe(true);
    const r = await svc.alarmAction(store, demoViewer("member"), createMockOlarmClient(), { command: "arm", area: 1 });
    expect(r).toMatchObject({ ok: false, status: 403 });
  });
});

describe("failed lockups and caps", () => {
  it("admins record failed lockups with only checklist items", async () => {
    const store = fresh();
    const r = await svc.recordLockup(store, demoViewer("admin"), { occurred_on: "2026-12-06", member_id: "demo-m-5", missed: ["[Placeholder] Windows closed", "made up"] });
    expect(r.ok && r.events[0].type).toBe("failed_lockup");
    expect(store.state.lockups[0]).toMatchObject({ personName: "Chris Sample", missed: ["[Placeholder] Windows closed"] });
    expect(await svc.recordLockup(store, demoViewer("member"), { occurred_on: "2026-12-06", person_name: "X" })).toMatchObject({ status: 403 });
  });

  it("admins edit any group's cap; empty means exempt; others can't", async () => {
    const store = fresh();
    expect((await svc.setCap(store, demoViewer("admin"), "demo-g-missio-men", 6)).ok).toBe(true);
    expect(store.state.groups.find((g) => g.id === "demo-g-missio-men")?.cap).toBe(6);
    expect((await svc.setCap(store, demoViewer("admin"), "demo-g-ops", 6)).ok).toBe(true);
    expect((await svc.setCap(store, demoViewer("admin"), "demo-g-missio-men", null)).ok).toBe(true);
    expect(store.state.groups.find((g) => g.id === "demo-g-missio-men")?.cap).toBeNull();
    expect(await svc.setCap(store, demoViewer("admin"), "demo-g-missio-men", 201)).toMatchObject({ status: 400 });
    expect(await svc.setCap(store, demoViewer("sponsor"), "demo-g-missio-men", 9)).toMatchObject({ status: 403 });
  });

  it("won't set a cap below the places already held", async () => {
    const store = fresh();
    expect(await svc.setCap(store, demoViewer("admin"), "demo-g-helpers", 2)).toMatchObject({ ok: false, status: 409 });
    expect(store.state.groups.find((g) => g.id === "demo-g-helpers")?.cap).toBe(3);
    expect((await svc.setCap(store, demoViewer("admin"), "demo-g-helpers", 3)).ok).toBe(true);
    // Removing a cap is always fine.
    expect((await svc.setCap(store, demoViewer("admin"), "demo-g-helpers", "")).ok).toBe(true);
  });
});

describe("cap floor race", () => {
  it("a DB refusal (someone took a place meanwhile) is a friendly 409, not a 500", async () => {
    const store = fresh();
    store.setCap = async () => ({ ok: false, error: "ops_access_cap_below_held", code: "conflict" });
    expect(await svc.setCap(store, demoViewer("admin"), "demo-g-helpers", 4)).toMatchObject({ ok: false, status: 409 });
  });
});

describe("school-leader funnel", () => {
  const ask = { full_name: "Pat Principal", email: "p@example.test", reason: "Head of Karabo school", season_end: "2027-03-31" };

  it("creates a pending, unsponsored request of its own type and raises a Slack event; never auto-approved", async () => {
    const store = fresh("school");
    const v = demoViewer("school");
    const r = await svc.requestSelf(store, v, ask);
    expect(r.ok && r.events[0].type).toBe("request_created");
    expect(store.state.members.find((m) => m.fullName === "Pat Principal")).toMatchObject({
      requestType: "school_leader_self",
      groupId: "demo-g-schools",
      userId: v.userId,
      sponsorId: null,
      status: "pending",
    });
  });

  it("needs a reason and a season end, and only one live request each", async () => {
    const store = fresh("school");
    const v = demoViewer("school");
    expect(await svc.requestSelf(store, v, { ...ask, reason: "" })).toMatchObject({ ok: false, status: 400 });
    expect(await svc.requestSelf(store, v, { ...ask, season_end: "" })).toMatchObject({ ok: false, status: 400 });
    expect((await svc.requestSelf(store, v, ask)).ok).toBe(true);
    expect(await svc.requestSelf(store, v, ask)).toMatchObject({ ok: false, status: 409 });
  });

  it("the requester can't decide it; another admin can", async () => {
    const store = fresh("admin");
    const admin = demoViewer("admin");
    // An admin asking for themselves still can't decide their own request.
    const r = await svc.requestSelf(store, admin, ask);
    expect(r.ok).toBe(true);
    const id = store.state.members.find((m) => m.fullName === "Pat Principal")!.id;
    expect(await svc.decide(store, admin, id, "approved")).toMatchObject({ ok: false, status: 403 });
    const other = { ...demoViewer("admin"), userId: "demo-u-admin2", name: "Second Admin" };
    expect((await svc.decide(store, other, id, "approved")).ok).toBe(true);
  });

  it("the sponsored request path can't carry the school-leader type, and core groups refuse it", async () => {
    const store = fresh("school");
    const before = store.state.members.length;
    const r = await store.insertMember({
      groupId: "demo-g-lt",
      userId: demoViewer("school").userId,
      requestType: "school_leader_self",
      sponsorId: null,
      fullName: "X",
      email: null,
      phone: null,
      sponsorName: null,
      reason: "r",
      seasonEnd: null,
      status: "pending",
      decidedAt: null,
      decidedByName: null,
    });
    expect(r.ok).toBe(false);
    expect(store.state.members.length).toBe(before);
  });
});
