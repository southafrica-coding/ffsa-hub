import { describe, expect, it } from "vitest";
import { createFakeSupabase, filterValue, type FakeQuery, type FakeResult } from "@/lib/testing/fake-supabase";
import { getSidebarAccess } from "@/lib/sidebar-access";
import { accessNavFor, NO_ACCESS_NAV } from "./nav";
import { ACCESS_ADMIN_KEY, ACCESS_FACE_KEY, ACCESS_WALKTHROUGH_KEY } from "./access";

// A tiny world for one signed-in person. accessNavFor must give exactly the answer
// canOpenAccess gives the page, so these are the page's own rules.
type World = {
  active?: boolean;
  roles?: string[]; // role names, any scope
  grants?: string[]; // unscoped permission keys, held directly
  leads?: boolean; // active leader of an active staff ministry
  listStatus?: string | null; // the person's ops_access_members row, if any
  fail?: string; // a table whose reads error
};

function world(w: World) {
  return createFakeSupabase({
    user: { id: "u1" },
    resolve: (q: FakeQuery): FakeResult => {
      if (w.fail === q.table) return { data: null, error: { message: "boom" } };
      switch (q.table) {
        case "users":
          return { data: [{ id: "u1", first_name: "Test", last_name: "Person", preferred_name: null, is_active: w.active ?? true }] };
        case "user_roles":
          // Every row carries what the sidebar and the page helpers each read.
          return { data: (w.roles ?? []).map((name, i) => ({ role_id: `r${i}`, scope_type: null, scope_id: null, roles: { name } })) };
        case "user_permissions": {
          const key = filterValue(q, "eq", "permissions.key");
          const held = (w.grants ?? []).filter((k) => key === undefined || k === key);
          return { data: held.map((k, i) => ({ id: `p${i}`, scope_type: null, scope_id: null, permissions: { module: "operations", key: k } })) };
        }
        case "role_permissions":
          return { data: [] };
        case "staff_ministry_members":
          return { data: w.leads ? [{ staff_ministry_id: "m1" }] : [] };
        case "ops_access_members": {
          const allowed = (filterValue(q, "in", "status") ?? []) as string[];
          return { data: w.listStatus && allowed.includes(w.listStatus) ? [{ id: "row1" }] : [] };
        }
        default:
          return { data: [] };
      }
    },
  });
}

const nav = (w: World) => accessNavFor(world(w).client, "u1");

describe("accessNavFor: who finds Building access (the page's own canOpenAccess rule)", () => {
  it("an access admin (the grant) can open it and is an admin", async () => {
    expect(await nav({ grants: [ACCESS_ADMIN_KEY] })).toEqual({ canOpen: true, isAdmin: true });
  });

  it("super admins and admins can open it and are admins", async () => {
    expect(await nav({ roles: ["super_admin"] })).toEqual({ canOpen: true, isAdmin: true });
    expect(await nav({ roles: ["admin"] })).toEqual({ canOpen: true, isAdmin: true });
  });

  it("the face enroller, walkthrough sign-off and ministry leaders can open it but are not admins", async () => {
    expect(await nav({ grants: [ACCESS_FACE_KEY] })).toEqual({ canOpen: true, isAdmin: false });
    expect(await nav({ grants: [ACCESS_WALKTHROUGH_KEY] })).toEqual({ canOpen: true, isAdmin: false });
    expect(await nav({ leads: true })).toEqual({ canOpen: true, isAdmin: false });
  });

  it("someone with a pending, approved or active list row can open it but is not an admin", async () => {
    for (const listStatus of ["pending", "approved", "active"]) {
      expect(await nav({ listStatus })).toEqual({ canOpen: true, isAdmin: false });
    }
  });

  it("everyone else gets nothing: other roles, other grants, a revoked or removed list row", async () => {
    expect(await nav({})).toEqual(NO_ACCESS_NAV);
    expect(await nav({ roles: ["staff", "comms_admin", "events_admin"] })).toEqual(NO_ACCESS_NAV);
    expect(await nav({ grants: ["operations.team", "operations.maintenance.lead"] })).toEqual(NO_ACCESS_NAV);
    expect(await nav({ listStatus: "revoked" })).toEqual(NO_ACCESS_NAV);
    expect(await nav({ listStatus: "removed" })).toEqual(NO_ACCESS_NAV);
  });

  it("a deactivated account gets nothing, even an admin", async () => {
    expect(await nav({ active: false, roles: ["super_admin"], grants: [ACCESS_ADMIN_KEY] })).toEqual(NO_ACCESS_NAV);
  });

  it("no signed-in user: nothing, and no query", async () => {
    const f = world({});
    expect(await accessNavFor(f.client, null)).toEqual(NO_ACCESS_NAV);
    expect(await accessNavFor(f.client, undefined)).toEqual(NO_ACCESS_NAV);
    expect(f.queries).toHaveLength(0);
  });

  it("any read error means no, never a broken menu", async () => {
    expect(await nav({ fail: "users", roles: ["admin"] })).toEqual(NO_ACCESS_NAV);
    expect(await nav({ fail: "ops_access_members", listStatus: "active" })).toEqual(NO_ACCESS_NAV);
    const throws = { from: () => { throw new Error("down"); } };
    expect(await accessNavFor(throws, "u1")).toEqual(NO_ACCESS_NAV);
  });

  it("only reads: no write and no rpc", async () => {
    const f = world({ roles: ["admin"], grants: [ACCESS_ADMIN_KEY], leads: true, listStatus: "active" });
    await accessNavFor(f.client, "u1");
    expect(f.queries.length).toBeGreaterThan(0);
    for (const q of f.queries) {
      expect(q.action).toBe("select");
      expect(q.rpc).toBeUndefined();
    }
  });
});

// The menu entry is decided in getSidebarAccess from what it has already loaded
// (building-access/nav.ts). It must give the page's own answer, person for person.
describe("the menu entry and canOpenAccess agree", () => {
  const people: Array<[string, World, boolean]> = [
    ["super admin", { roles: ["super_admin"] }, true],
    ["admin", { roles: ["admin"] }, true],
    ["access admin", { grants: [ACCESS_ADMIN_KEY] }, true],
    ["face enroller", { grants: [ACCESS_FACE_KEY] }, true],
    ["walkthrough sign-off", { grants: [ACCESS_WALKTHROUGH_KEY] }, true],
    ["ministry leader", { leads: true }, true],
    ["pending list row", { listStatus: "pending" }, true],
    ["approved list row", { listStatus: "approved" }, true],
    ["active list row", { listStatus: "active" }, true],
    ["revoked list row", { listStatus: "revoked" }, false],
    ["plain staff", { roles: ["staff"] }, false],
    ["other operations grants", { roles: ["staff"], grants: ["operations.team", "operations.maintenance.lead"] }, false],
    ["nobody", {}, false],
  ];

  it.each(people)("%s", async (_who, w, expected) => {
    expect((await nav(w)).canOpen).toBe(expected);
    const access = await getSidebarAccess(world(w).client);
    expect(access.menuLoadFailed).toBe(false);
    expect(access.permittedModules.has("building-access")).toBe(expected);
  });

  it("a deactivated account gets no menu at all", async () => {
    const access = await getSidebarAccess(world({ active: false, roles: ["super_admin"] }).client);
    expect(access.permittedModules.has("building-access")).toBe(false);
  });

  it("a failed list or ministry read means no entry, and does not flag the menu as failed", async () => {
    for (const [fail, rest] of [["ops_access_members", { listStatus: "active" }], ["staff_ministry_members", { leads: true }]] as const) {
      const access = await getSidebarAccess(world({ fail, roles: ["staff"], ...rest }).client);
      expect(access.permittedModules.has("building-access")).toBe(false);
      expect(access.menuLoadFailed).toBe(false);
    }
  });

  it("admins are decided with no building-access read at all", async () => {
    for (const roles of [["super_admin"], ["admin"]]) {
      const f = world({ roles });
      await getSidebarAccess(f.client);
      expect(f.queries.map((q) => q.table)).not.toContain("ops_access_members");
      expect(f.queries.map((q) => q.table)).not.toContain("staff_ministry_members");
    }
  });
});
