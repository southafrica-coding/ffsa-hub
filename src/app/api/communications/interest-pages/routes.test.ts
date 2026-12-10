import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllEnvs());

// The admin routes must refuse anyone without communications access before
// touching the database.

const state = vi.hoisted(() => ({
  user: { id: "u1" } as { id: string } | null,
  canManage: false,
  adminCalls: 0,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: state.user } }) } }),
}));
vi.mock("@/lib/api-auth", () => ({ canManageComms: async () => state.canManage }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    state.adminCalls += 1;
    throw new Error("must not reach the database");
  },
}));

import { GET as listGET, POST as createPOST } from "./route";
import { GET as pageGET, PATCH as pagePATCH } from "./[id]/route";
import { POST as closePOST } from "./[id]/close/route";
import { POST as reopenPOST } from "./[id]/reopen/route";
import { GET as signupsGET } from "./[id]/signups/route";
import { GET as exportGET } from "./[id]/export/route";

const params = { params: Promise.resolve({ id: "page-1" }) };
const req = (method = "GET", body?: unknown) =>
  new Request("http://localhost/api/communications/interest-pages", {
    method,
    ...(body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}),
  });

const calls: [string, () => Promise<Response>][] = [
  ["list", () => listGET()],
  ["create", () => createPOST(req("POST", { slug: "abc", title: "A" }))],
  ["get", () => pageGET(req(), params)],
  ["edit", () => pagePATCH(req("PATCH", { title: "B" }), params)],
  ["close", () => closePOST(req("POST"), params)],
  ["reopen", () => reopenPOST(req("POST"), params)],
  ["signups", () => signupsGET(req(), params)],
  ["export", () => exportGET(req(), params)],
];

beforeEach(() => {
  state.user = { id: "u1" };
  state.canManage = false;
  state.adminCalls = 0;
});

describe("interest-page admin routes", () => {
  it.each(calls)("%s → 403 without communications access", async (_n, call) => {
    const res = await call();
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "forbidden" });
    expect(state.adminCalls).toBe(0);
  });

  it.each(calls)("%s → 401 when signed out", async (_n, call) => {
    state.user = null;
    const res = await call();
    expect(res.status).toBe(401);
    expect(state.adminCalls).toBe(0);
  });
});

describe("preview deployments (share the prod DB)", () => {
  beforeEach(() => {
    state.canManage = true;
    vi.stubEnv("VERCEL_ENV", "preview");
  });

  it.each(calls.filter(([n]) => ["create", "edit", "close", "reopen"].includes(n)))(
    "admin write %s → 403 preview_writes_disabled before auth or DB",
    async (_n, call) => {
      const res = await call();
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ error: "preview_writes_disabled" });
      expect(state.adminCalls).toBe(0);
    }
  );

  it("PREVIEW_WRITES_DISABLED=1 outside Vercel also refuses", async () => {
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("PREVIEW_WRITES_DISABLED", "1");
    expect((await calls.find(([n]) => n === "create")![1]()).status).toBe(403);
  });

  it.each(calls.filter(([n]) => ["list", "get", "signups", "export"].includes(n)))(
    "admin read %s is not refused by the preview check",
    async (_n, call) => {
      // Reads pass the preview check and reach the store (mocked to throw).
      await expect(call()).rejects.toThrow("must not reach the database");
      expect(state.adminCalls).toBeGreaterThan(0);
    }
  );
});
