import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFakeSupabase,
  filterValue,
  permissionWorldResolver,
  type FakeQuery,
  type PermissionWorld,
} from "@/lib/testing/fake-supabase";

// POST /api/labels used to accept any signed-in user. It now uses the same
// communications write gate as label rename/delete: canManageComms with
// communications.manage_labels (roles: super_admin, admin, comms_admin).

// The real findOrCreateLabel runs against the fake client, so the tests can
// tell "returned the existing label" (slug lookup hit, no insert) from
// "created a new one" (insert into labels).
const state = vi.hoisted(() => ({
  client: null as unknown,
  queries: [] as FakeQuery[],
  existing: [] as Array<{ id: string; name: string; slug: string }>,
  // When set, an insert into labels fails the way Postgres would on the
  // unique slug: it proves a test that expects 200 with an existing slug
  // only passes because findOrCreateLabel returned the existing row.
  insertError: null as unknown,
  revalidated: 0,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => state.client,
}));
vi.mock("@/lib/cached-reads", () => ({
  revalidateLabelsCache: () => {
    state.revalidated += 1;
  },
}));

import { POST } from "./route";

function as(world: PermissionWorld | null) {
  const fake = createFakeSupabase({
    user: world ? { id: "u1" } : null,
    resolve: (q) => {
      if (q.table === "labels") {
        if (q.action === "insert") {
          if (state.insertError) return { data: null, error: state.insertError };
          return { data: { id: "lab-1", name: "Welcome team", slug: "welcome-team" } };
        }
        const slug = filterValue(q, "eq", "slug");
        if (slug !== undefined) {
          return { data: state.existing.find((l) => l.slug === slug) ?? null };
        }
        return { data: [] };
      }
      return (world ? permissionWorldResolver(world)(q) : null) ?? { data: [] };
    },
  });
  state.client = fake.client;
  state.queries = fake.queries;
}

const labelQueries = (action: string) =>
  state.queries.filter((q) => q.table === "labels" && q.action === action);
const labelLookups = () =>
  labelQueries("select").filter((q) => filterValue(q, "eq", "slug") !== undefined);

const role = (name: string): PermissionWorld => ({
  roles: [{ id: `r-${name}`, name }],
  direct: [],
});

const postRaw = (body: string) =>
  POST(
    new Request("https://hub.test/api/labels", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    })
  );

const post = (body: unknown) => postRaw(JSON.stringify(body));

const FORBIDDEN = {
  error: "You don't have permission to create labels. Ask a communications manager.",
};

beforeEach(() => {
  state.queries = [];
  state.existing = [];
  state.insertError = null;
  state.revalidated = 0;
});

describe("POST /api/labels", () => {
  it("401 when not signed in", async () => {
    as(null);
    const res = await post({ name: "Welcome team" });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Not authenticated" });
    expect(labelQueries("insert")).toEqual([]);
    expect(state.revalidated).toBe(0);
  });

  it("403 for a signed-in caller without communications manage", async () => {
    as(role("staff"));
    const res = await post({ name: "Welcome team" });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual(FORBIDDEN);
    expect(labelQueries("insert")).toEqual([]);
    expect(state.revalidated).toBe(0);
  });

  it("403 for a communications permission that is not label manage", async () => {
    as({
      roles: [],
      direct: [{ module: "communications", key: "communications.send_emails" }],
    });
    const res = await post({ name: "Welcome team" });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual(FORBIDDEN);
    expect(labelQueries("insert")).toEqual([]);
  });

  it("a comms manager can create a label", async () => {
    as(role("comms_admin"));
    const res = await post({ name: "Welcome team", category: "outreach" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: "lab-1",
      name: "Welcome team",
      slug: "welcome-team",
    });
    const inserts = labelQueries("insert");
    expect(inserts).toHaveLength(1);
    expect(labelLookups()).toHaveLength(1);
    expect(state.revalidated).toBe(1);
  });

  it("admin, super_admin, and a manage_labels grant can create a label", async () => {
    for (const world of [
      role("admin"),
      role("super_admin"),
      {
        roles: [],
        direct: [{ module: "communications", key: "communications.manage_labels" }],
      } satisfies PermissionWorld,
    ]) {
      as(world);
      expect((await post({ name: "Night watch" })).status).toBe(200);
      expect(labelQueries("insert")).toHaveLength(1);
    }
  });

  it("a manager posting an existing slug gets 200 with the existing label, and no duplicate is inserted", async () => {
    state.existing = [{ id: "lab-existing", name: "Welcome team", slug: "welcome-team" }];
    state.insertError = { code: "23505", message: "duplicate key value violates unique constraint" };
    as(role("comms_admin"));
    const res = await post({ name: "Welcome Team" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: "lab-existing",
      name: "Welcome team",
      slug: "welcome-team",
    });
    expect(labelLookups()).toHaveLength(1);
    expect(labelQueries("insert")).toEqual([]);
  });

  it("a non-manager posting an existing slug gets 403, and the slug is never looked up", async () => {
    state.existing = [{ id: "lab-existing", name: "Welcome team", slug: "welcome-team" }];
    as(role("staff"));
    const res = await post({ name: "Welcome team" });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual(FORBIDDEN);
    expect(labelLookups()).toEqual([]);
    expect(labelQueries("insert")).toEqual([]);
  });

  it("a non-manager sending malformed JSON gets 403, not 400", async () => {
    as(role("staff"));
    const res = await postRaw("{ not json");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual(FORBIDDEN);
    expect(state.queries.filter((q) => q.table === "labels")).toEqual([]);
  });
});
