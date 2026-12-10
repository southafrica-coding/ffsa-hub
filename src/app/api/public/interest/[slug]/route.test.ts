import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeStore, makePage } from "@/lib/interest/test-fakes";

const store = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/interest/data", async (orig) => ({
  ...(await orig<typeof import("@/lib/interest/data")>()),
  supabaseInterestStore: () => store.current,
}));

import { GET } from "./route";

const call = (slug: string) => GET(new Request(`http://localhost/api/public/interest/${slug}`), { params: Promise.resolve({ slug }) });

let fake: FakeStore;
beforeEach(() => {
  fake = new FakeStore();
  fake.nowMs = Date.now();
  store.current = fake;
});

describe("GET /api/public/interest/:slug", () => {
  it("open page → 200 without id or label_id", async () => {
    fake.pages.push(makePage());
    const res = await call("outreach-2027");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ state: "open", slug: "outreach-2027" });
    expect(body).not.toHaveProperty("id");
    expect(body).not.toHaveProperty("labelId");
  });

  it("closed page → 410 with ONLY title and closed message", async () => {
    fake.pages.push(makePage({ isClosed: true }));
    const res = await call("outreach-2027");
    expect(res.status).toBe(410);
    expect(await res.json()).toEqual({
      state: "closed",
      title: "Outreach 2027",
      closedMessage: "This sign-up is closed. Thank you for your interest.",
    });
  });

  it("not yet open or unknown → 404", async () => {
    fake.pages.push(makePage({ opensAt: new Date(Date.now() + 86_400_000).toISOString() }));
    expect((await call("outreach-2027")).status).toBe(404);
    expect((await call("nope")).status).toBe(404);
  });
});

describe("public POST on a preview deployment", () => {
  it("refuses with 403 preview_writes_disabled and never creates a client", async () => {
    vi.resetModules();
    const created = vi.fn(() => {
      throw new Error("must not reach the database");
    });
    vi.doMock("@/lib/supabase/admin", () => ({ createAdminClient: created }));
    const { POST } = await import("./route");
    vi.stubEnv("VERCEL_ENV", "preview");
    const res = await POST(
      new Request("http://localhost/api/public/interest/outreach-2027", {
        method: "POST",
        body: JSON.stringify({ firstName: "T", email: "t@example.test" }),
      }),
      { params: Promise.resolve({ slug: "outreach-2027" }) }
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ ok: false, error: "preview_writes_disabled" });
    expect(created).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});
