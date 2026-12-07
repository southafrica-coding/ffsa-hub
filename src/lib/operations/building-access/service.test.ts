import { describe, expect, it } from "vitest";
import { demoSeed, demoViewer } from "./demo";
import { DemoStore } from "./demo-store";
import { createMockOlarmClient } from "./olarm";
import * as svc from "./service";

const ENV = {};
const fresh = (persona: "admin" | "sponsor" | "member" = "admin") => new DemoStore(demoSeed(persona), () => new Date("2026-12-07T19:00:00Z"), ENV);

describe("sponsor request", () => {
  it("blocks a full group before any row is made", async () => {
    const store = fresh("sponsor");
    const before = store.state.members.length;
    const r = await svc.createRequest(store, demoViewer("sponsor"), { group_id: "demo-g-missio-men", full_name: "New Person", reason: "Help" });
    expect(r).toMatchObject({ ok: false, status: 409 });
    expect(store.state.members.length).toBe(before);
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

describe("decisions", () => {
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
    expect((await svc.tickWalkthrough(store, demoViewer("member"), id)).ok).toBe(true);
    expect(store.state.members.find((m) => m.id === id)?.status).toBe("approved");
    expect(await svc.markFace(store, demoViewer("member"), id)).toMatchObject({ ok: false, status: 403 });
    expect((await svc.markFace(store, admin, id)).ok).toBe(true);
    expect(store.state.members.find((m) => m.id === id)?.status).toBe("active");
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

  it("admins edit sponsored caps, never core ones", async () => {
    const store = fresh();
    expect((await svc.setCap(store, demoViewer("admin"), "demo-g-missio-men", 6)).ok).toBe(true);
    expect(await svc.setCap(store, demoViewer("admin"), "demo-g-ops", 6)).toMatchObject({ status: 400 });
    expect(await svc.setCap(store, demoViewer("sponsor"), "demo-g-missio-men", 9)).toMatchObject({ status: 403 });
  });
});
