import { describe, expect, it, vi } from "vitest";
// main has no vitest alias for server-only (the Departments stack adds one); mock it like the rest of main.
vi.mock("server-only", () => ({}));
import { loadViewer, superAdminAlarmAllowed } from "./access";
import { demoSeed, demoViewer } from "./demo";
import { DemoStore } from "./demo-store";
import { createMockOlarmClient } from "./olarm";
import { quickAlarmView } from "./quick";
import { viewerAlarmAllowed } from "./rules";
import * as svc from "./service";
import { alarmShortcutFor } from "./shortcut";
import type { Viewer } from "./types";

// An active super admin who is NOT on the access list (no ops_access_members row).
const superAdmin: Viewer = { ...demoViewer("school"), userId: "u-super", name: "Super Admin", isAdmin: true, alarmBySuperAdmin: true };
// A plain admin, and an operations.access.admin holder: both count as access admins, neither has the alarm.
const plainAdmin: Viewer = { ...demoViewer("school"), userId: "u-admin", name: "Plain Admin", isAdmin: true, alarmBySuperAdmin: false };
const accessAdminHolder: Viewer = { ...demoViewer("school"), userId: "u-opsadmin", name: "Access Admin", isAdmin: true, alarmBySuperAdmin: false };

const ENV = { NODE_ENV: "development" };
const fresh = () => new DemoStore(demoSeed("admin"), () => new Date("2026-12-10T12:00:00Z"), ENV);

/** A chainable, awaitable fake of the supabase query builder, one answer per table. */
function fakeClient(opts: {
  user?: { is_active: boolean | null } | null;
  roles?: { scope_type: string | null; roles: { name: string } }[];
  rpc?: { data: unknown; error: unknown } | "throw";
}) {
  const answer: Record<string, unknown> = {
    users: { id: "u", first_name: "S", last_name: "A", preferred_name: null, is_active: opts.user === undefined ? true : (opts.user?.is_active ?? null) },
    user_roles: opts.roles ?? [],
  };
  const builder = (table: string) => {
    const result = { data: table === "users" && opts.user === null ? null : (answer[table] ?? []), error: null };
    const p: unknown = new Proxy(() => undefined, {
      get(_t, prop) {
        if (prop === "then") return (res: (v: unknown) => unknown) => res(result);
        return () => p;
      },
    });
    return p;
  };
  const rpc = vi.fn(async () => {
    if (opts.rpc === "throw") throw new Error("down");
    return opts.rpc ?? { data: false, error: null };
  });
  return { from: vi.fn(builder), rpc };
}
const SUPER = [{ scope_type: null, roles: { name: "super_admin" } }];

describe("viewerAlarmAllowed: the one rule the tab, /alarm and every press use", () => {
  it("an active super admin with no list row is allowed", () => {
    expect(viewerAlarmAllowed(superAdmin, demoSeed("admin").members)).toBe(true);
  });
  it("a plain admin and an operations.access.admin holder with no row are not", () => {
    expect(viewerAlarmAllowed(plainAdmin, demoSeed("admin").members)).toBe(false);
    expect(viewerAlarmAllowed(accessAdminHolder, demoSeed("admin").members)).toBe(false);
  });
  it("list members are unchanged: active + onboarded yes; not onboarded, removed, no row no", () => {
    const members = demoSeed("admin").members;
    expect(viewerAlarmAllowed(demoViewer("member"), members)).toBe(true);
    expect(viewerAlarmAllowed(demoViewer("returner"), members)).toBe(false);
    expect(viewerAlarmAllowed(demoViewer("school"), members)).toBe(false);
    expect(viewerAlarmAllowed({ userId: "demo-u-alex", alarmBySuperAdmin: false }, members)).toBe(false);
  });
});

describe("/alarm quick page and the OPS Alarm tab (quickAlarmView, same rule as the tab)", () => {
  it("a super admin with no row is ready; a plain admin and an access-admin holder with no row get no_access", () => {
    const snap = demoSeed("admin");
    expect(quickAlarmView({ ...snap, viewer: superAdmin }).kind).toBe("ready");
    expect(quickAlarmView({ ...snap, viewer: plainAdmin })).toEqual({ kind: "no_access", reason: "not_on_list" });
    expect(quickAlarmView({ ...snap, viewer: accessAdminHolder })).toEqual({ kind: "no_access", reason: "not_on_list" });
  });
  it("a super admin still sees 'not connected' when the alarm isn't connected here", () => {
    expect(quickAlarmView({ ...demoSeed("admin"), viewer: superAdmin, alarmControl: "off" })).toEqual({ kind: "not_connected" });
  });
  it("an existing active list member is unchanged", () => {
    expect(quickAlarmView(demoSeed("member")).kind).toBe("ready");
    expect(quickAlarmView(demoSeed("returner"))).toMatchObject({ kind: "no_access", reason: "not_onboarded" });
  });
});

describe("server press (alarmAction): the UI rule AND the database check", () => {
  it("a super admin with no row presses, and it is logged under their name", async () => {
    const store = fresh();
    const r = await svc.alarmAction(store, superAdmin, createMockOlarmClient(), { command: "arm", area: 1 });
    expect(r.ok).toBe(true);
    expect(store.state.alarmLog[0]).toMatchObject({ command: "arm", area: 1, result: "ok", actorName: "Super Admin" });
  });
  it("the database check still has the last word: SQL says no (515 not applied) → refused 403, logged under their name", async () => {
    const store = fresh();
    store.alarmAllowedOnServer = async () => false;
    const r = await svc.alarmAction(store, superAdmin, createMockOlarmClient(), { command: "arm", area: 1 });
    expect(r).toMatchObject({ ok: false, status: 403 });
    expect(store.state.alarmLog[0]).toMatchObject({ result: "refused", actorName: "Super Admin" });
  });
  it("a plain admin and an access-admin holder with no row are refused, and logged as refused", async () => {
    for (const v of [plainAdmin, accessAdminHolder]) {
      const store = fresh();
      const r = await svc.alarmAction(store, v, createMockOlarmClient(), { command: "arm", area: 1 });
      expect(r).toMatchObject({ ok: false, status: 403 });
      expect(store.state.alarmLog[0]).toMatchObject({ result: "refused", actorName: v.name });
      expect(store.state.areas[0].state).not.toBe("armed");
    }
  });
  it("an existing active list member presses exactly as before; an unboarded one is refused", async () => {
    const ok = fresh();
    expect((await svc.alarmAction(ok, demoViewer("member"), createMockOlarmClient(), { command: "arm", area: 1 })).ok).toBe(true);
    const no = fresh();
    expect(await svc.alarmAction(no, demoViewer("returner"), createMockOlarmClient(), { command: "arm", area: 1 })).toMatchObject({ ok: false, status: 403 });
  });
  it("a super admin still needs confirm to disarm, and no Olarm call is made when not connected", async () => {
    const store = fresh();
    expect(await svc.alarmAction(store, superAdmin, createMockOlarmClient({ 1: "armed" }), { command: "disarm", area: 1 })).toMatchObject({ ok: false, status: 400 });
    expect(await svc.alarmAction(store, superAdmin, null, { command: "arm", area: 1 })).toMatchObject({ ok: false, status: 503 });
  });
});

describe("loadViewer / superAdminAlarmAllowed: how 'active super admin' is worked out", () => {
  it("global super_admin role, active, and the database says yes → true", async () => {
    const c = fakeClient({ roles: SUPER, rpc: { data: true, error: null } });
    expect(await superAdminAlarmAllowed(c, "u-super")).toBe(true);
    expect(c.rpc).toHaveBeenCalledWith("ops_access_alarm_allowed", { p_user: "u-super" });
    expect((await loadViewer(c, "u-super"))?.alarmBySuperAdmin).toBe(true);
  });
  it("a plain admin (or any other role) is false, and the database is not even asked", async () => {
    const c = fakeClient({ roles: [{ scope_type: null, roles: { name: "admin" } }], rpc: { data: true, error: null } });
    expect(await superAdminAlarmAllowed(c, "u-admin")).toBe(false);
    expect(c.rpc).not.toHaveBeenCalled();
    expect((await loadViewer(c, "u-admin"))?.alarmBySuperAdmin).toBe(false);
  });
  it("a super_admin role scoped to a program/team/event does not count (global only, like is_admin())", async () => {
    const c = fakeClient({ roles: [{ scope_type: "program", roles: { name: "super_admin" } }], rpc: { data: true, error: null } });
    expect(await superAdminAlarmAllowed(c, "u")).toBe(false);
  });
  it("an operations.access.admin holder with no super_admin role is false", async () => {
    const c = fakeClient({ roles: [], rpc: { data: true, error: null } });
    expect(await superAdminAlarmAllowed(c, "u")).toBe(false);
  });
  it("an inactive super admin: loadViewer returns null (no viewer at all), and the database check would also say no", async () => {
    const inactive = fakeClient({ user: { is_active: false }, roles: SUPER, rpc: { data: false, error: null } });
    expect(await loadViewer(inactive, "u-super")).toBeNull();
    expect(await superAdminAlarmAllowed(inactive, "u-super")).toBe(false);
  });
  it("fails closed: 515 not applied (database says false), an RPC error, a thrown error", async () => {
    expect(await superAdminAlarmAllowed(fakeClient({ roles: SUPER, rpc: { data: false, error: null } }), "u")).toBe(false);
    expect(await superAdminAlarmAllowed(fakeClient({ roles: SUPER, rpc: { data: null, error: { message: "boom" } } }), "u")).toBe(false);
    expect(await superAdminAlarmAllowed(fakeClient({ roles: SUPER, rpc: "throw" }), "u")).toBe(false);
  });
});

describe("dashboard Alarm card: the database answer is the only input (so a super admin gets it once 515 is in)", () => {
  const LIVE = { VERCEL_ENV: "production", OLARM_API_TOKEN: "t".repeat(40), OLARM_DEVICE_ID: "dev-1", OLARM_AREAS: "1:Main building" };
  it("shown when ops_access_alarm_allowed is true (super admin after 515); hidden when false (anyone else, or 515 not applied)", async () => {
    expect(await alarmShortcutFor(fakeClient({ rpc: { data: true, error: null } }), "u-super", LIVE)).toMatchObject({ show: true });
    expect(await alarmShortcutFor(fakeClient({ rpc: { data: false, error: null } }), "u-admin", LIVE)).toEqual({ show: false });
  });
});
