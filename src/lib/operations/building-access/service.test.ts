import { vi, describe, expect, it } from "vitest";
// main has no vitest alias for server-only (the Departments stack adds one); mock it like the rest of main.
vi.mock("server-only", () => ({}));
import { demoSeed, demoViewer } from "./demo";
import { DemoStore } from "./demo-store";
import { alarmAreasFor, alarmControlFor, createMockOlarmClient, getOlarmClient, type OlarmClient } from "./olarm";
import * as svc from "./service";
import type { OlarmSlot } from "./store";
import type { AlarmState, DemoPersona } from "./types";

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

  it("r8: the alarm is an allow-list: live only on production with all three Olarm settings, the mock only where the demo runs", async () => {
    const LIVE = { VERCEL_ENV: "production", OLARM_API_TOKEN: "api_test-token-123", OLARM_DEVICE_ID: "dev-123abc", OLARM_AREAS: "1:Main building,2:Offices" };
    expect(alarmControlFor({ VERCEL_ENV: "production" })).toBe("off");
    expect(getOlarmClient({}, { VERCEL_ENV: "production" })).toBeNull();
    // Retired switch does nothing on its own.
    expect(alarmControlFor({ VERCEL_ENV: "production", OPS_ACCESS_ALARM_ENABLED: "1" })).toBe("off");
    for (const missing of ["OLARM_API_TOKEN", "OLARM_DEVICE_ID", "OLARM_AREAS"] as const) {
      expect(alarmControlFor({ ...LIVE, [missing]: "" })).toBe("off");
    }
    expect(alarmControlFor({ ...LIVE, OLARM_AREAS: "0:Bad" })).toBe("off");
    expect(alarmControlFor({ ...LIVE, OLARM_DEVICE_ID: "../x" })).toBe("off");
    expect(alarmControlFor(LIVE)).toBe("live");
    expect(alarmAreasFor(LIVE)).toEqual([
      { num: 1, label: "Main building" },
      { num: 2, label: "Offices" },
    ]);
    const prodClient = getOlarmClient({}, LIVE, { fetch: async () => new Response("{}", { status: 401 }) })!;
    expect(prodClient.mock).toBe(false);
    // Previews and local dev: the mock (never the real API), even with the settings present.
    expect(alarmControlFor({ ...LIVE, VERCEL_ENV: "preview" })).toBe("mock");
    expect(getOlarmClient({}, { VERCEL_ENV: "preview" })!.mock).toBe(true);
    expect(alarmControlFor({ NODE_ENV: "production" })).toBe("off");
    expect(alarmAreasFor({ VERCEL_ENV: "production" })).toEqual([]);

    const store = fresh();
    const v = demoViewer("member");
    const off = await svc.alarmAction(store, v, null, { command: "arm", area: 1 });
    expect(off).toMatchObject({ ok: false, status: 503 });
    expect(off.ok === false && off.error).toMatch(/isn't connected/);
    expect(store.state.alarmLog[0]).toMatchObject({ result: "refused", detail: "Alarm not connected (Olarm settings missing)" });
    // A 401 from Olarm: "needs attention", logged as an error with the status.
    const bad = await svc.alarmAction(store, v, prodClient, { command: "arm", area: 1 }, { areas: alarmAreasFor(LIVE) });
    expect(bad).toMatchObject({ ok: false, status: 502 });
    expect(bad.ok === false && bad.error).toMatch(/Alarm connection needs attention/);
    expect(store.state.alarmLog[0]).toMatchObject({ result: "error", olarmStatus: 401, mock: false });
    expect(JSON.stringify(store.state.alarmLog)).not.toMatch(/api_test-token/);
    // An area outside OLARM_AREAS is refused before any call.
    expect(await svc.alarmAction(store, v, prodClient, { command: "arm", area: 3 }, { areas: alarmAreasFor(LIVE) })).toMatchObject({ status: 400 });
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

/** A scripted Olarm: what the POST answers, and what the GET then reads back. */
function scripted(send: Awaited<ReturnType<OlarmClient["action"]>>, after: AlarmState | "fail", raw = "arm") {
  const calls: string[] = [];
  const client: OlarmClient = {
    mock: false,
    async action(command, area) {
      calls.push(`POST ${command} ${area}`);
      return send;
    },
    async readState() {
      calls.push("GET");
      if (after === "fail") return { ok: false, kind: "timeout", status: null };
      return { ok: true, status: 200, areas: [{ num: 1, state: after, raw, label: "Hall" }] };
    },
  };
  return { client, calls };
}
const AREA1 = [{ num: 1, label: "Main building" }];
const LIVE_OPTS = { areas: AREA1, readbackDelayMs: 0 };

describe("r8: live Olarm flow (scripted client, never the real API)", () => {
  it("reads the state back after a 200 and logs what the alarm really did", async () => {
    const store = fresh();
    const v = demoViewer("member");
    const { client, calls } = scripted({ ok: true, status: 200 }, "armed");
    expect((await svc.alarmAction(store, v, client, { command: "arm", area: 1 }, LIVE_OPTS)).ok).toBe(true);
    expect(calls).toEqual(["POST arm 1", "GET"]);
    expect(store.state.alarmLog[0]).toMatchObject({ command: "arm", area: 1, result: "ok", olarmStatus: 200, stateAfter: "armed", mock: false, actorName: v.name });
    expect(store.state.areas[0].state).toBe("armed");
  });

  it("a 200 that didn't arm (zone open) is logged unconfirmed and shown as the real state", async () => {
    const store = fresh();
    const { client } = scripted({ ok: true, status: 200 }, "notready", "notready");
    const r = await svc.alarmAction(store, demoViewer("member"), client, { command: "arm", area: 1 }, LIVE_OPTS);
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(r.ok === false && r.error).toMatch(/not ready/);
    expect(store.state.alarmLog[0]).toMatchObject({ result: "unconfirmed", stateAfter: "notready", olarmStatus: 200 });
    expect(store.state.alarmLog[0].detail).toMatch(/area-arm.*notready/);
    const again = scripted({ ok: true, status: 200 }, "fail");
    const r2 = await svc.alarmAction(fresh(), demoViewer("member"), again.client, { command: "stay", area: 1 }, LIVE_OPTS);
    expect(r2).toMatchObject({ ok: false, status: 409 });
  });

  it("a timeout says the alarm may have changed; every failure is logged", async () => {
    const store = fresh();
    const { client, calls } = scripted({ ok: false, kind: "timeout", status: null }, "armed");
    const r = await svc.alarmAction(store, demoViewer("member"), client, { command: "disarm", area: 1, confirm: true }, LIVE_OPTS);
    expect(r).toMatchObject({ ok: false, status: 504 });
    expect(r.ok === false && r.error).toMatch(/may or may not have changed/);
    expect(calls).toEqual(["POST disarm 1"]);
    expect(store.state.alarmLog[0]).toMatchObject({ command: "disarm", result: "error" });
  });

  it("no Olarm call when the slot is taken (global 20 s) or the person is over their limit", async () => {
    for (const [reason, re] of [["busy", /Try again in 12 seconds/], ["user_limit", /Wait two minutes/]] as const) {
      const store = fresh();
      store.claimOlarmSlot = async () => ({ ok: false, reason, retryAfter: 12 });
      const { client, calls } = scripted({ ok: true, status: 200 }, "armed");
      const r = await svc.alarmAction(store, demoViewer("member"), client, { command: "arm", area: 1 }, LIVE_OPTS);
      expect(r).toMatchObject({ ok: false, status: 429 });
      expect(r.ok === false && r.error).toMatch(re);
      expect(calls).toEqual([]);
      expect(store.state.alarmLog[0]).toMatchObject({ result: "refused" });
    }
  });

  it("gates are checked before the slot or any call, on every request", async () => {
    const store = fresh();
    let claimed = 0;
    store.claimOlarmSlot = async () => (claimed++, { ok: true });
    const { client, calls } = scripted({ ok: true, status: 200 }, "armed");
    const r = await svc.alarmAction(store, demoViewer("school"), client, { command: "arm", area: 1 }, LIVE_OPTS);
    expect(r).toMatchObject({ ok: false, status: 403 });
    expect(await svc.alarmAction(store, demoViewer("member"), client, { command: "disarm", area: 1 }, LIVE_OPTS)).toMatchObject({ status: 400 });
    expect(claimed).toBe(0);
    expect(calls).toEqual([]);
    store.alarmAllowedOnServer = async () => false;
    expect(await svc.alarmAction(store, demoViewer("member"), client, { command: "arm", area: 1 }, LIVE_OPTS)).toMatchObject({ status: 403 });
    expect(calls).toEqual([]);
  });

  it("the page-open read: once, only for alarm-allowed people, cached when busy, needs_attention on 401", async () => {
    const store = fresh();
    const members = store.state.members;
    const ok = scripted({ ok: true, status: 200 }, "armed");
    expect(await svc.refreshAlarmState(store, demoViewer("member"), ok.client, members, AREA1)).toBe("ok");
    expect(ok.calls).toEqual(["GET"]);
    expect(store.state.areas[0].state).toBe("armed");
    expect(await svc.refreshAlarmState(store, demoViewer("school"), ok.client, members, AREA1)).toBe("cached");
    expect(await svc.refreshAlarmState(store, demoViewer("member"), createMockOlarmClient(), members)).toBeUndefined();
    expect(await svc.refreshAlarmState(store, demoViewer("member"), null, members)).toBeUndefined();
    expect(ok.calls).toEqual(["GET"]);
    store.claimOlarmSlot = async () => ({ ok: false, reason: "busy", retryAfter: 5 });
    expect(await svc.refreshAlarmState(store, demoViewer("member"), ok.client, members, AREA1)).toBe("cached");
    expect(ok.calls).toEqual(["GET"]);
    store.claimOlarmSlot = async () => ({ ok: true });
    const denied: OlarmClient = { mock: false, action: async () => ({ ok: true, status: 200 }), readState: async () => ({ ok: false, kind: "auth", status: 403 }) };
    expect(await svc.refreshAlarmState(store, demoViewer("member"), denied, members, AREA1)).toBe("needs_attention");
    expect(store.state.alarmLog[0]).toMatchObject({ command: "read", area: 0, result: "error", olarmStatus: 403 });
  });
});

describe("r9: Review S1/S2/N4/N5 in the app layer", () => {
  it("S2: a page-open read that finds the cache fresh makes no call, and never blocks the press", async () => {
    const store = fresh();
    const kinds: string[] = [];
    store.claimOlarmSlot = async (kind: "action" | "read"): Promise<OlarmSlot> => (kinds.push(kind), kind === "read" ? { ok: false, reason: "fresh", retryAfter: 12 } : { ok: true });
    const { client, calls } = scripted({ ok: true, status: 200 }, "armed");
    expect(await svc.refreshAlarmState(store, demoViewer("member"), client, store.state.members, AREA1)).toBe("cached");
    expect(calls).toEqual([]);
    expect((await svc.alarmAction(store, demoViewer("member"), client, { command: "arm", area: 1 }, LIVE_OPTS)).ok).toBe(true);
    expect(kinds).toEqual(["read", "action"]);
    expect(calls).toEqual(["POST arm 1", "GET"]);
  });

  it("N4: the page-open read caches only OLARM_AREAS areas; a press outside them is logged as area 0", async () => {
    const store = fresh();
    const set: number[] = [];
    store.setAreaState = async (area) => void set.push(area);
    const two: OlarmClient = {
      mock: false,
      action: async () => ({ ok: true, status: 200 }),
      readState: async () => ({ ok: true, status: 200, areas: [1, 2, 3].map((n) => ({ num: n, state: "armed" as const, raw: "arm", label: null })) }),
    };
    expect(await svc.refreshAlarmState(store, demoViewer("member"), two, store.state.members, AREA1)).toBe("ok");
    expect(set).toEqual([1]);
    expect(await svc.alarmAction(store, demoViewer("member"), two, { command: "arm", area: 2 }, LIVE_OPTS)).toMatchObject({ status: 400 });
    expect(store.state.alarmLog[0]).toMatchObject({ area: 0, result: "refused", detail: "Unknown area" });
  });

  it("N5: on an unconfigured Hub a crafted press says 'not connected', not 'unknown area'", async () => {
    const store = fresh();
    const r = await svc.alarmAction(store, demoViewer("member"), null, { command: "arm", area: 7 }, { areas: [] });
    expect(r).toMatchObject({ ok: false, status: 503 });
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
