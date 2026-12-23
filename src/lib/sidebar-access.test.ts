import { describe, it, expect } from "vitest";
import { getSidebarAccess } from "@/lib/sidebar-access";
import {
  createFakeSupabase,
  measure,
  permissionWorldResolver,
  type FakeQuery,
  type PermissionWorld,
} from "@/lib/testing/fake-supabase";

function client(world: PermissionWorld, opts: { latencyMs?: number; fail?: (q: FakeQuery) => boolean } = {}) {
  return createFakeSupabase({
    user: { id: "u1" },
    latencyMs: opts.latencyMs,
    resolve: (q) =>
      opts.fail?.(q)
        ? { data: null, error: { message: "boom" } }
        : permissionWorldResolver(world)(q) ?? { data: [] },
  });
}

const sorted = (s: Set<string>) => [...s].sort();

describe("getSidebarAccess", () => {
  it("returns an empty menu for a signed-out visitor", async () => {
    const f = createFakeSupabase({ user: null });
    const access = await getSidebarAccess(f.client);
    expect(access).toEqual({
      userRoles: [],
      roleNames: [],
      permittedModules: new Set(),
      staffSignals: { directUnscopedGrant: false, staffRoleBundle: false, schoolsStaff: false },
      menuLoadFailed: false,
    });
    expect(f.queries).toHaveLength(0);
  });

  it("super_admin: roles only, no permission lookups", async () => {
    const f = client({ roles: [{ id: "r1", name: "super_admin" }], direct: [] });
    const access = await getSidebarAccess(f.client);
    expect(access.userRoles).toEqual(["super_admin"]);
    // Admins see Building access (the page lets them in) with no extra read.
    expect([...access.permittedModules]).toEqual(["building-access"]);
    // The Legal → Documents list check runs for every role, super_admin included.
    expect(f.queries.map((q) => q.table).sort()).toEqual(["rpc:legal_any_access", "user_roles", "users"]);
  });

  it("adds Legal → Documents only when the access-list check says yes", async () => {
    const world = { roles: [{ id: "r1", name: "super_admin" }], direct: [] };
    const yes = createFakeSupabase({
      user: { id: "u1" },
      resolve: (q) => (q.table === "rpc:legal_any_access" ? { data: true } : permissionWorldResolver(world)(q) ?? { data: [] }),
    });
    expect([...(await getSidebarAccess(yes.client)).permittedModules].sort()).toEqual(["building-access", "legal-documents"]);

    const failing = client(world, { fail: (q) => q.table === "rpc:legal_any_access" });
    const access = await getSidebarAccess(failing.client);
    expect(access.permittedModules.has("legal-documents")).toBe(false);
    expect(access.menuLoadFailed).toBe(false);
  });

  it("unions direct grants and role-bundle grants, with the bookings/users aliases", async () => {
    const f = client({
      roles: [
        { id: "r1", name: "staff" },
        { id: "r2", name: "events_admin" },
      ],
      direct: [
        { module: "events", key: "events.view" },
        { module: "schools", key: "schools.manage" },
      ],
      bundles: {
        r1: [{ module: "vehicles", key: "vehicles.view" }],
        r2: [{ module: "equipment", key: "equipment.view" }, { module: "contacts", key: "contacts.read" }],
      },
    });
    const access = await getSidebarAccess(f.client);
    expect(access.userRoles).toEqual(["staff", "events_admin"]);
    expect(sorted(access.permittedModules)).toEqual(
      ["bookings", "contacts", "equipment", "events", "schools", "users", "vehicles"].sort()
    );
    expect(access.menuLoadFailed).toBe(false);
  });

  it("vehicles.manage lights Fleet (its Settings is the bookable vehicle list), direct or by role; vehicles.view doesn't", async () => {
    const direct = await getSidebarAccess(client({ roles: [{ id: "r1", name: "staff" }], direct: [{ module: "vehicles", key: "vehicles.manage" }] }).client);
    expect(sorted(direct.permittedModules)).toEqual(["bookings", "fleet", "vehicles"]);
    const byRole = await getSidebarAccess(
      client({ roles: [{ id: "r1", name: "staff" }], direct: [], bundles: { r1: [{ module: "vehicles", key: "vehicles.manage" }] } }).client
    );
    expect(byRole.permittedModules.has("fleet")).toBe(true);
    const viewer = await getSidebarAccess(client({ roles: [{ id: "r1", name: "staff" }], direct: [{ module: "vehicles", key: "vehicles.view" }] }).client);
    expect(viewer.permittedModules.has("fleet")).toBe(false);
  });

  it("a role bundle's schools.manage also lights up Users", async () => {
    const f = client({
      roles: [{ id: "r1", name: "program_leader" }],
      direct: [],
      bundles: { r1: [{ module: "schools", key: "schools.manage" }] },
    });
    expect(sorted((await getSidebarAccess(f.client)).permittedModules)).toEqual(["schools", "users"]);
  });

  it("flags menuLoadFailed (after a retry) when the roles read fails", async () => {
    const f = client({ roles: [], direct: [] }, { fail: (q) => q.table === "user_roles" });
    const access = await getSidebarAccess(f.client);
    expect(access.menuLoadFailed).toBe(true);
    expect(f.queries.filter((q) => q.table === "user_roles")).toHaveLength(2);
  });

  it("flags menuLoadFailed when the direct-permissions read fails", async () => {
    const f = client(
      { roles: [{ id: "r1", name: "staff" }], direct: [] },
      { fail: (q) => q.table === "user_permissions" }
    );
    expect((await getSidebarAccess(f.client)).menuLoadFailed).toBe(true);
  });

  it("a failed role-bundle read is best-effort: direct grants still show", async () => {
    const f = client(
      { roles: [{ id: "r1", name: "staff" }], direct: [{ module: "events", key: "events.view" }] },
      { fail: (q) => q.table === "role_permissions" }
    );
    const access = await getSidebarAccess(f.client);
    expect(access.menuLoadFailed).toBe(false);
    expect(sorted(access.permittedModules)).toEqual(["events"]);
  });

  it("keeps an unscoped grant, lights Training for a program-scoped leader, and ignores a contact-only grant", async () => {
    const unscoped = await getSidebarAccess(
      client({
        roles: [{ id: "pl", name: "program_leader" }],
        direct: [{ module: "events", key: "events.view" }],
        bundles: { pl: [{ module: "schools", key: "schools.manage" }] },
      }).client
    );
    expect(unscoped.userRoles).toEqual(["program_leader"]);
    expect(sorted(unscoped.permittedModules)).toEqual(["events", "schools", "users"]);

    const scoped = await getSidebarAccess(
      client({
        roles: [{ id: "pl", name: "program_leader", scopeType: "program", scopeId: "prog-a" }],
        direct: [{ module: "events", key: "events.view", scopeType: "program", scopeId: "prog-a" }],
        bundles: { pl: [{ module: "schools", key: "schools.manage" }] },
      }).client
    );
    expect(scoped.userRoles).toEqual([]);
    expect(scoped.roleNames).toEqual(["program_leader"]);
    expect(sorted(scoped.permittedModules)).toEqual(["schools"]);

    const contactOnly = await getSidebarAccess(
      client({
        roles: [{ id: "s", name: "staff" }],
        direct: [{ module: "schools", key: "schools.assignable_as_contact", scopeType: "program", scopeId: "prog-a" }],
      }).client
    );
    expect(contactOnly.permittedModules.has("schools")).toBe(false);
  });

  it("gives a deactivated account an empty menu", async () => {
    const access = await getSidebarAccess(
      client({
        active: false,
        roles: [{ id: "r1", name: "super_admin" }],
        direct: [{ module: "events", key: "events.view" }],
      }).client
    );
    expect(access).toEqual({
      userRoles: [],
      roleNames: [],
      permittedModules: new Set(),
      staffSignals: { directUnscopedGrant: false, staffRoleBundle: false, schoolsStaff: false },
      menuLoadFailed: false,
    });
  });

  it("a program staff seat lights up Training without a schools permission", async () => {
    const f = createFakeSupabase({
      user: { id: "u1" },
      resolve: (q) => {
        if (q.table === "program_staff") return { data: [{ id: "ps1" }] };
        return permissionWorldResolver({ roles: [{ id: "r1", name: "staff" }], direct: [] })(q) ?? { data: [] };
      },
    });
    expect(sorted((await getSidebarAccess(f.client)).permittedModules)).toEqual(["schools"]);
  });

  it("takes at most four round trips, including the Training scope lookup", async () => {
    const f = client(
      { roles: [{ id: "r1", name: "staff" }], direct: [], bundles: { r1: [{ module: "events", key: "events.view" }] } },
      { latencyMs: 20 }
    );
    const { roundTrips } = await measure(20, () => getSidebarAccess(f.client));
    expect(roundTrips).toBeLessThanOrEqual(4);
  });

  it("an unscoped comms_admin gets Forms; staff and events_admin do not", async () => {
    const comms = await getSidebarAccess(client({ roles: [{ id: "r1", name: "comms_admin" }], direct: [] }).client);
    expect(comms.permittedModules.has("forms")).toBe(true);
    const others = await getSidebarAccess(
      client({ roles: [{ id: "r1", name: "staff" }, { id: "r2", name: "events_admin" }], direct: [] }).client
    );
    expect(others.permittedModules.has("forms")).toBe(false);
  });
});
