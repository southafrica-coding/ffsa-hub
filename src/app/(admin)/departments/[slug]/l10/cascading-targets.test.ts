import { describe, expect, it, vi } from "vitest";
import { loadCascadingTargets } from "./cascading-targets";

vi.mock("server-only", () => ({}));

type Row = Record<string, unknown>;

/** Minimal stand-in for the session client's from().select().eq().order() chain. */
function fakeClient(rows: Row[] | null, error: unknown = null) {
  const calls: Array<[string, ...unknown[]]> = [];
  const chain = {
    eq(column: string, value: boolean) {
      calls.push(["eq", column, value]);
      return chain;
    },
    order(column: string, opts: { ascending: boolean }) {
      calls.push(["order", column, opts.ascending]);
      return Promise.resolve({ data: rows, error });
    },
  };
  return {
    calls,
    client: {
      from(table: string) {
        calls.push(["from", table]);
        return {
          select(columns: string) {
            calls.push(["select", columns]);
            return chain;
          },
        };
      },
    },
  };
}

describe("loadCascadingTargets (M1)", () => {
  it("returns active departments as { id, slug, name } with UUIDs for target_department_id", async () => {
    const { client, calls } = fakeClient([
      { id: "11111111-1111-4111-8111-111111111111", slug: "operations", name: "Operations", is_active: true },
      { id: "22222222-2222-4222-8222-222222222222", slug: "worship", name: "Prayer & Worship", is_active: true },
    ]);
    const targets = await loadCascadingTargets(client);
    expect(targets).toEqual([
      { id: "11111111-1111-4111-8111-111111111111", slug: "operations", name: "Operations" },
      { id: "22222222-2222-4222-8222-222222222222", slug: "worship", name: "Prayer & Worship" },
    ]);
    expect(calls).toContainEqual(["from", "staff_ministries"]);
    expect(calls).toContainEqual(["eq", "is_active", true]);
  });

  it("shows why GET /api/departments cannot feed the picker: its real body is a bare DepartmentSummary[] with no id", async () => {
    // Real GET /api/departments shape (bare array; DepartmentSummary has slug and name but no id).
    const realDepartmentsBody = [
      { slug: "operations", name: "Operations", cluster: null, parentSlug: null, active: true, budgetOnly: false },
      { slug: "worship", name: "Prayer & Worship", cluster: null, parentSlug: null, active: true, budgetOnly: false },
    ];
    expect(Array.isArray(realDepartmentsBody)).toBe(true);
    expect((realDepartmentsBody as unknown as { departments?: unknown }).departments).toBeUndefined();
    expect(realDepartmentsBody.every((d) => !("id" in d))).toBe(true);

    // Even if those rows were read directly, rows without an id are dropped rather than sent as bad targets.
    const { client } = fakeClient(realDepartmentsBody);
    expect(await loadCascadingTargets(client)).toEqual([]);
  });

  it("fails soft to an empty list on a read error or a client without from()", async () => {
    const { client } = fakeClient(null, { message: "boom" });
    expect(await loadCascadingTargets(client)).toEqual([]);
    expect(await loadCascadingTargets(null)).toEqual([]);
    expect(await loadCascadingTargets({})).toEqual([]);
  });
});
