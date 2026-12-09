import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ── In-memory stand-in for the service-role client ─────────────────────────
type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let failing: Set<string>; // "table:op" pairs that return an error
let raceOnInsert: boolean; // org_staff_roles insert hits the unique key
let emptyDelete: boolean; // delete matches nothing (lost a race)
let seq: number;
let seenEq: Array<{ table: string; key: string; value: unknown }>;

function from(table: string) {
  const filters: Array<[string, unknown]> = [];
  let op: "select" | "insert" | "delete" = "select";
  let payload: Row = {};
  let mode: "many" | "maybe" | "single" = "many";
  let returning = false;
  const run = () => {
    if (failing.has(`${table}:${op}`)) return { data: null, error: { message: `${table} ${op} failed`, code: "XX000" } };
    const rows = (tables[table] ??= []);
    const match = rows.filter((r) => filters.every(([k, v]) => r[k] === v));
    if (op === "insert") {
      const dup = table === "org_staff_roles" && rows.some((r) => ["user_id", "org_id", "role"].every((k) => r[k] === payload[k]));
      if (raceOnInsert && table === "org_staff_roles") return { data: null, error: { message: "duplicate", code: "23505" } };
      if (dup) return { data: null, error: { message: "duplicate", code: "23505" } };
      seq += 1;
      const row = { id: `row-${seq}`, created_at: `2026-12-02T10:00:0${seq % 10}.000Z`, ...payload };
      rows.push(row);
      return { data: row, error: null };
    }
    if (op === "delete") {
      const toRemove = emptyDelete ? [] : match;
      if (!emptyDelete) tables[table] = rows.filter((r) => !match.includes(r));
      return { data: returning ? toRemove : null, error: null };
    }
    const shaped = table === "user_roles" ? match.map((r) => ({ roles: { name: r.name } })) : match;
    if (mode === "many") return { data: shaped, error: null };
    if (mode === "maybe") return { data: shaped[0] ?? null, error: null };
    return shaped[0] ? { data: shaped[0], error: null } : { data: null, error: { message: "no rows", code: "PGRST116" } };
  };
  const q = {
    select: () => ((returning = op === "delete" || op === "insert"), q),
    order: () => q,
    eq: (k: string, v: unknown) => (filters.push([k, v]), seenEq.push({ table, key: k, value: v }), q),
    insert: (p: Row) => ((op = "insert"), (payload = p), q),
    delete: () => ((op = "delete"), q),
    maybeSingle: () => ((mode = "maybe"), Promise.resolve(run())),
    single: () => ((mode = "single"), Promise.resolve(run())),
    then: (resolve: (v: unknown) => unknown) => Promise.resolve(run()).then(resolve),
  };
  return q;
}

let signedIn: string | null;
let isAdmin: boolean;
const callerIsAdmin = vi.fn(async () => isAdmin);
let adminEnv = true;

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: signedIn ? { id: signedIn } : null } }) } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    if (!adminEnv) throw new Error("missing env");
    return { from };
  },
}));
vi.mock("@/lib/auth/check-role-grant", () => ({ callerIsAdmin: (...a: unknown[]) => callerIsAdmin(...(a as [])) }));

import { GET, POST } from "@/app/api/admin/users/[userId]/missio-roles/route";
import { DELETE } from "@/app/api/admin/users/[userId]/missio-roles/[role]/route";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const TARGET = "22222222-2222-4222-8222-222222222222";
// Hex letters so an upper-case form is a different string (all-digit ids wouldn't catch the bug).
const ADMIN_HEX = "abcdefab-1111-4111-8111-111111111111";
const TARGET_HEX = "cdefabcd-2222-4222-8222-222222222222";
const MISSIO = "org-missio";
const URL_BASE = "https://hub.test/api/admin/users";

const getRoles = (userId = TARGET) =>
  GET(new Request(`${URL_BASE}/${userId}/missio-roles`), { params: Promise.resolve({ userId }) });
const post = (body: unknown, userId = TARGET) =>
  POST(
    new NextRequest(`${URL_BASE}/${userId}/missio-roles`, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ userId }) }
  );
const del = (role: string, userId = TARGET) =>
  DELETE(new Request(`${URL_BASE}/${userId}/missio-roles/${role}`, { method: "DELETE" }), {
    params: Promise.resolve({ userId, role }),
  });

const held = (user = TARGET) => tables.org_staff_roles.filter((r) => r.user_id === user).map((r) => r.role);

beforeEach(() => {
  seq = 0;
  failing = new Set();
  raceOnInsert = false;
  emptyDelete = false;
  seenEq = [];
  adminEnv = true;
  signedIn = ADMIN;
  isAdmin = true;
  callerIsAdmin.mockClear();
  tables = {
    organisations: [
      { id: "org-ffsa", slug: "ffsa" },
      { id: MISSIO, slug: "missio" },
    ],
    users: [{ id: ADMIN }, { id: TARGET }],
    org_staff_roles: [],
    user_roles: [],
    audit_logs: [],
  };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("auth", () => {
  it.each([
    ["GET", () => getRoles()],
    ["POST", () => post({ role: "coach" })],
    ["DELETE", () => del("coach")],
  ])("%s: no session → 401 unauthenticated", async (_m, call) => {
    signedIn = null;
    const res = await call();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthenticated" });
    expect(tables.audit_logs).toHaveLength(0);
  });

  it.each([
    ["GET", () => getRoles()],
    ["POST", () => post({ role: "coach" })],
    ["DELETE", () => del("coach")],
  ])("%s: not an FFSA admin → 403 forbidden, nothing written", async (_m, call) => {
    isAdmin = false;
    const res = await call();
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "forbidden" });
    expect(tables.org_staff_roles).toHaveLength(0);
    expect(tables.audit_logs).toHaveLength(0);
  });

  it("uses the Permissions tab's admin check on the caller", async () => {
    await getRoles();
    expect(callerIsAdmin).toHaveBeenCalledWith(expect.anything(), ADMIN);
  });

  it("a missing service key or Missio org is a 500 server_error", async () => {
    adminEnv = false;
    expect(await (await getRoles()).json()).toEqual({ error: "server_error" });
    adminEnv = true;
    tables.organisations = [{ id: "org-ffsa", slug: "ffsa" }];
    const res = await post({ role: "coach" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "server_error" });
  });
});

describe("GET", () => {
  it("lists every Missio role, admin and finance included, with grantedAt", async () => {
    tables.org_staff_roles = [
      { id: "a", user_id: TARGET, org_id: MISSIO, role: "pastor", created_at: "2026-11-01T08:00:00.000Z" },
      { id: "b", user_id: TARGET, org_id: MISSIO, role: "finance", created_at: "2026-11-02T08:00:00.000Z" },
      { id: "c", user_id: TARGET, org_id: MISSIO, role: "admin", created_at: "2026-11-03T08:00:00.000Z" },
      { id: "d", user_id: TARGET, org_id: "org-ffsa", role: "coach", created_at: "2026-11-04T08:00:00.000Z" },
      { id: "e", user_id: ADMIN, org_id: MISSIO, role: "coach", created_at: "2026-11-05T08:00:00.000Z" },
    ];
    const res = await getRoles();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      roles: [
        { role: "pastor", grantedAt: "2026-11-01T08:00:00.000Z" },
        { role: "finance", grantedAt: "2026-11-02T08:00:00.000Z" },
        { role: "admin", grantedAt: "2026-11-03T08:00:00.000Z" },
      ],
      hasFfsaStaffRole: false,
    });
  });

  it("hasFfsaStaffRole is true for FFSA staff roles and false for membership-only roles", async () => {
    tables.user_roles = [{ user_id: TARGET, name: "student" }];
    expect((await (await getRoles()).json()).hasFfsaStaffRole).toBe(false);
    tables.user_roles.push({ user_id: TARGET, name: "events_admin" });
    expect((await (await getRoles()).json()).hasFfsaStaffRole).toBe(true);
  });

  it("empty list for someone with no Missio roles; reading yourself is allowed", async () => {
    expect(await (await getRoles()).json()).toEqual({ roles: [], hasFfsaStaffRole: false });
    expect((await getRoles(ADMIN)).status).toBe(200);
  });

  it("unknown or malformed user → 404 user_not_found", async () => {
    for (const id of ["33333333-3333-4333-8333-333333333333", "not-a-uuid"]) {
      const res = await getRoles(id);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "user_not_found" });
    }
  });

  it("a failed read → 500 server_error", async () => {
    failing.add("org_staff_roles:select");
    const res = await getRoles();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "server_error" });
  });
});

describe("POST", () => {
  it.each(["pastor", "coach", "house_church_leader", "team_leader"])("grants %s → 201 and one audit row", async (role) => {
    const res = await post({ role });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toEqual({ role, grantedAt: expect.any(String) });
    expect(held()).toEqual([role]);
    expect(tables.org_staff_roles[0]).toMatchObject({ org_id: MISSIO, granted_by: ADMIN });
    expect(tables.audit_logs).toHaveLength(1);
    expect(tables.audit_logs[0]).toMatchObject({
      user_id: ADMIN,
      action: "missio.role_granted",
      resource_type: "org_staff_role",
      resource_id: TARGET,
      changes: { role, org: "missio", targetUserId: TARGET },
    });
  });

  it("the Missio org is resolved server-side: a client orgId is ignored", async () => {
    await post({ role: "coach", orgId: "org-ffsa", org_id: "org-ffsa" });
    expect(tables.org_staff_roles[0]).toMatchObject({ org_id: MISSIO });
  });

  it("unknown, missing, non-string and unparseable roles → 400 invalid_role", async () => {
    for (const body of [{ role: "wizard" }, { role: "" }, {}, { role: 7 }, { role: null }, "not json", "null", "[]"]) {
      const res = await post(body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_role" });
    }
    expect(tables.org_staff_roles).toHaveLength(0);
    expect(tables.audit_logs).toHaveLength(0);
  });

  it.each(["admin", "finance"])("%s → 400 role_not_editable, nothing written", async (role) => {
    const res = await post({ role });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "role_not_editable" });
    expect(tables.org_staff_roles).toHaveLength(0);
    expect(tables.audit_logs).toHaveLength(0);
  });

  it("editing yourself → 403 self_edit, nothing written", async () => {
    const res = await post({ role: "coach" }, ADMIN);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "self_edit" });
    expect(tables.org_staff_roles).toHaveLength(0);
    expect(tables.audit_logs).toHaveLength(0);
  });

  it("an upper-case self id → 403 self_edit, nothing written", async () => {
    signedIn = ADMIN_HEX;
    tables.users = [{ id: ADMIN_HEX }, { id: TARGET }];
    const res = await post({ role: "coach" }, ADMIN_HEX.toUpperCase());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "self_edit" });
    expect(tables.org_staff_roles).toHaveLength(0);
    expect(tables.audit_logs).toHaveLength(0);
  });

  it("an upper-case id of another user grants against the lower-case id", async () => {
    tables.users = [{ id: ADMIN }, { id: TARGET_HEX }];
    const res = await post({ role: "coach" }, TARGET_HEX.toUpperCase());
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ role: "coach", grantedAt: expect.any(String) });
    expect(tables.org_staff_roles).toEqual([expect.objectContaining({ user_id: TARGET_HEX, org_id: MISSIO, role: "coach" })]);
    expect(tables.audit_logs[0]).toMatchObject({ resource_id: TARGET_HEX, changes: expect.objectContaining({ targetUserId: TARGET_HEX }) });
    const idLookups = seenEq.filter((e) => (e.table === "users" && e.key === "id") || (e.table === "org_staff_roles" && e.key === "user_id"));
    expect(idLookups.length).toBeGreaterThan(0);
    expect(idLookups.every((e) => e.value === TARGET_HEX)).toBe(true);
  });

  it("unknown user → 404 user_not_found", async () => {
    const res = await post({ role: "coach" }, "33333333-3333-4333-8333-333333333333");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "user_not_found" });
    expect(tables.org_staff_roles).toHaveLength(0);
  });

  it("granting twice → 409 already_granted, one row, one audit row", async () => {
    expect((await post({ role: "coach" })).status).toBe(201);
    const again = await post({ role: "coach" });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "already_granted" });
    expect(held()).toEqual(["coach"]);
    expect(tables.audit_logs).toHaveLength(1);
  });

  it("losing a race on the unique key is also 409 already_granted, with no audit row", async () => {
    raceOnInsert = true;
    const res = await post({ role: "coach" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "already_granted" });
    expect(tables.audit_logs).toHaveLength(0);
  });

  it("a failed audit write undoes the grant → 500 server_error", async () => {
    failing.add("audit_logs:insert");
    const res = await post({ role: "coach" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "server_error" });
    expect(held()).toEqual([]);
  });

  it("a failed write → 500 server_error and no audit row", async () => {
    failing.add("org_staff_roles:insert");
    const res = await post({ role: "coach" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "server_error" });
    expect(tables.audit_logs).toHaveLength(0);
  });
});

describe("DELETE", () => {
  const seed = (role: string, extra: Row = {}) =>
    tables.org_staff_roles.push({
      id: `seed-${role}`,
      user_id: TARGET,
      org_id: MISSIO,
      role,
      granted_by: ADMIN,
      campus: null,
      created_at: "2026-11-01T08:00:00.000Z",
      ...extra,
    });

  it("removes the role → 204 empty body and one audit row", async () => {
    seed("coach");
    seed("pastor");
    const res = await del("coach");
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    expect(held()).toEqual(["pastor"]);
    expect(tables.audit_logs).toHaveLength(1);
    expect(tables.audit_logs[0]).toMatchObject({
      user_id: ADMIN,
      action: "missio.role_removed",
      resource_type: "org_staff_role",
      resource_id: TARGET,
      changes: { role: "coach", org: "missio", targetUserId: TARGET },
    });
  });

  it("only touches the Missio org's row", async () => {
    seed("coach", { org_id: "org-ffsa", id: "other-org" });
    const res = await del("coach");
    expect(res.status).toBe(404);
    expect(tables.org_staff_roles).toHaveLength(1);
  });

  it("removing twice → 204 then 404 not_granted, one audit row", async () => {
    seed("coach");
    expect((await del("coach")).status).toBe(204);
    const again = await del("coach");
    expect(again.status).toBe(404);
    expect(await again.json()).toEqual({ error: "not_granted" });
    expect(tables.audit_logs).toHaveLength(1);
  });

  it.each(["admin", "finance"])("%s → 400 role_not_editable and the row stays", async (role) => {
    seed(role);
    const res = await del(role);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "role_not_editable" });
    expect(held()).toEqual([role]);
    expect(tables.audit_logs).toHaveLength(0);
  });

  it("unknown role → 400 invalid_role", async () => {
    const res = await del("wizard");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_role" });
  });

  it("editing yourself → 403 self_edit", async () => {
    tables.org_staff_roles.push({ id: "mine", user_id: ADMIN, org_id: MISSIO, role: "coach" });
    const res = await del("coach", ADMIN);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "self_edit" });
    expect(held(ADMIN)).toEqual(["coach"]);
    expect(tables.audit_logs).toHaveLength(0);
  });

  it("an upper-case self id → 403 self_edit, the row stays", async () => {
    signedIn = ADMIN_HEX;
    tables.users = [{ id: ADMIN_HEX }, { id: TARGET }];
    tables.org_staff_roles.push({ id: "mine", user_id: ADMIN_HEX, org_id: MISSIO, role: "coach" });
    const res = await del("coach", ADMIN_HEX.toUpperCase());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "self_edit" });
    expect(held(ADMIN_HEX)).toEqual(["coach"]);
    expect(tables.audit_logs).toHaveLength(0);
  });

  it("an upper-case id of another user removes against the lower-case id", async () => {
    tables.users = [{ id: ADMIN }, { id: TARGET_HEX }];
    tables.org_staff_roles.push({
      id: "seed-coach",
      user_id: TARGET_HEX,
      org_id: MISSIO,
      role: "coach",
      granted_by: ADMIN,
      campus: null,
      created_at: "2026-11-01T08:00:00.000Z",
    });
    const res = await del("coach", TARGET_HEX.toUpperCase());
    expect(res.status).toBe(204);
    expect(held(TARGET_HEX)).toEqual([]);
    expect(tables.audit_logs[0]).toMatchObject({ resource_id: TARGET_HEX, changes: expect.objectContaining({ targetUserId: TARGET_HEX }) });
    const idLookups = seenEq.filter((e) => (e.table === "users" && e.key === "id") || (e.table === "org_staff_roles" && e.key === "user_id"));
    expect(idLookups.length).toBeGreaterThan(0);
    expect(idLookups.every((e) => e.value === TARGET_HEX)).toBe(true);
  });

  it("a delete that matches no row (lost a race) → 404 not_granted, no audit row", async () => {
    seed("coach");
    emptyDelete = true;
    const res = await del("coach");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_granted" });
    expect(held()).toEqual(["coach"]);
    expect(tables.audit_logs).toHaveLength(0);
  });

  it("unknown user → 404 user_not_found", async () => {
    const res = await del("coach", "33333333-3333-4333-8333-333333333333");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "user_not_found" });
  });

  it("a failed audit write puts the row back as it was → 500 server_error", async () => {
    seed("coach", { created_at: "2026-10-10T08:00:00.000Z" });
    failing.add("audit_logs:insert");
    const res = await del("coach");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "server_error" });
    expect(tables.org_staff_roles).toEqual([
      expect.objectContaining({ id: "seed-coach", role: "coach", granted_by: ADMIN, created_at: "2026-10-10T08:00:00.000Z" }),
    ]);
  });

  it("a failed delete → 500 server_error and no audit row", async () => {
    seed("coach");
    failing.add("org_staff_roles:delete");
    const res = await del("coach");
    expect(res.status).toBe(500);
    expect(tables.audit_logs).toHaveLength(0);
  });
});
