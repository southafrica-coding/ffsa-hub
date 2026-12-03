import { describe, expect, it } from "vitest";
import { hasUnscopedPermission, isMaintenanceLead, isOpsTeam } from "./access";

// A tiny stand-in for the Supabase query builder: enough of select / eq /
// is / in / limit / maybeSingle to run the access checks against rows.
type Row = Record<string, unknown>;
type Db = Record<string, Row[]>;

const pick = (row: Row, path: string): unknown =>
  path.split(".").reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Row)[k] : undefined), row);

function fakeClient(db: Db) {
  return {
    from(table: string) {
      const tests: ((r: Row) => boolean)[] = [];
      let max = Infinity;
      const q = {
        select: () => q,
        eq: (col: string, v: unknown) => (tests.push((r) => pick(r, col) === v), q),
        is: (col: string, v: unknown) => (tests.push((r) => (pick(r, col) ?? null) === v), q),
        in: (col: string, vs: unknown[]) => (tests.push((r) => vs.includes(pick(r, col))), q),
        limit: (n: number) => ((max = n), q),
        rows: () => (db[table] ?? []).filter((r) => tests.every((t) => t(r))).slice(0, max),
        maybeSingle: () => Promise.resolve({ data: q.rows()[0] ?? null, error: null }),
        then: (ok: (v: { data: Row[]; error: null }) => unknown) => Promise.resolve({ data: q.rows(), error: null }).then(ok),
      };
      return q;
    },
  };
}

const TEAM = { key: "operations.team" };
const LEAD = { key: "operations.visiting_teams.lead" };

function base(extra: Partial<Db> = {}): Db {
  return {
    users: [{ id: "u", is_active: true }],
    user_roles: [],
    user_permissions: [],
    role_permissions: [],
    staff_ministry_members: [],
    ...extra,
  };
}

describe("hasUnscopedPermission", () => {
  it("counts a grant given for everything", async () => {
    const c = fakeClient(base({ user_permissions: [{ id: "p", user_id: "u", scope_type: null, permissions: TEAM }] }));
    expect(await hasUnscopedPermission(c, "u", "operations.team")).toBe(true);
  });

  it("ignores a grant scoped to one program, direct or through a role", async () => {
    const c = fakeClient(
      base({
        user_permissions: [{ id: "p", user_id: "u", scope_type: "program", scope_id: "x", permissions: TEAM }],
        user_roles: [{ user_id: "u", role_id: "r", scope_type: "program", scope_id: "x", roles: { name: "program_leader" } }],
        role_permissions: [{ role_id: "r", permissions: TEAM }],
      })
    );
    expect(await hasUnscopedPermission(c, "u", "operations.team")).toBe(false);
  });

  it("counts an unscoped role that bundles the key", async () => {
    const c = fakeClient(
      base({
        user_roles: [{ user_id: "u", role_id: "r", scope_type: null, roles: { name: "staff" } }],
        role_permissions: [{ role_id: "r", permissions: TEAM }],
      })
    );
    expect(await hasUnscopedPermission(c, "u", "operations.team")).toBe(true);
  });
});

describe("isOpsTeam", () => {
  it("lets an area lead through only if they're also on the team", async () => {
    const lead = { user_permissions: [{ id: "p", user_id: "u", scope_type: null, permissions: LEAD }] };
    expect(await isOpsTeam(fakeClient(base(lead)), "u")).toBe(false);
    const member = {
      ...lead,
      staff_ministry_members: [{ id: "m", user_id: "u", status: "active", staff_ministries: { slug: "operations", is_active: true } }],
    };
    expect(await isOpsTeam(fakeClient(base(member)), "u")).toBe(true);
  });

  it("passes admins and never an inactive account", async () => {
    const admin = { user_roles: [{ user_id: "u", role_id: "a", scope_type: null, roles: { name: "admin" } }] };
    expect(await isOpsTeam(fakeClient(base(admin)), "u")).toBe(true);
    expect(await isOpsTeam(fakeClient(base({ ...admin, users: [{ id: "u", is_active: false }] })), "u")).toBe(false);
  });
});

describe("isMaintenanceLead", () => {
  const MAINT = { key: "operations.maintenance.lead" };

  it("passes an unscoped Maintenance lead, even off the Ops team", async () => {
    const c = fakeClient(base({ user_permissions: [{ id: "p", user_id: "u", scope_type: null, permissions: MAINT }] }));
    expect(await isMaintenanceLead(c, "u")).toBe(true);
  });

  it("passes an admin", async () => {
    const c = fakeClient(base({ user_roles: [{ user_id: "u", role_id: "r", scope_type: null, roles: { name: "admin" } }] }));
    expect(await isMaintenanceLead(c, "u")).toBe(true);
  });

  it("refuses a lead key scoped to one program, another area's lead, the team, and inactive accounts", async () => {
    const scoped = { user_permissions: [{ id: "p", user_id: "u", scope_type: "program", scope_id: "x", permissions: MAINT }] };
    expect(await isMaintenanceLead(fakeClient(base(scoped)), "u")).toBe(false);
    const other = { user_permissions: [{ id: "p", user_id: "u", scope_type: null, permissions: LEAD }] };
    expect(await isMaintenanceLead(fakeClient(base(other)), "u")).toBe(false);
    const team = { user_permissions: [{ id: "p", user_id: "u", scope_type: null, permissions: TEAM }] };
    expect(await isMaintenanceLead(fakeClient(base(team)), "u")).toBe(false);
    const gone = { users: [{ id: "u", is_active: false }], user_permissions: [{ id: "p", user_id: "u", scope_type: null, permissions: MAINT }] };
    expect(await isMaintenanceLead(fakeClient(base(gone)), "u")).toBe(false);
  });
});
