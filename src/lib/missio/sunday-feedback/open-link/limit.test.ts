import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
const state = vi.hoisted(() => ({ limiter: null as null | { hit: (k: string, o: { limit: number; windowSeconds: number }) => Promise<unknown> } }));
vi.mock("@/lib/rate-limit", async (orig) => ({
  ...(await orig<typeof import("@/lib/rate-limit")>()),
  getRateLimiter: () => state.limiter,
}));

import { InMemoryRateLimiter } from "@/lib/rate-limit";

import { OPEN_LINK_IP_LIMIT, openLinkLimit } from "./limit";

const from = (ip: string) => new Request("http://hub.test/api/missio/sunday-feedback/open", { method: "POST", headers: { "x-forwarded-for": ip } });

describe("openLinkLimit", () => {
  beforeEach(() => {
    state.limiter = new InMemoryRateLimiter();
  });

  it("lets an IP through up to the limit, then answers 429 with Retry-After", async () => {
    for (let i = 0; i < OPEN_LINK_IP_LIMIT; i++) expect(await openLinkLimit(from("203.0.113.9"))).toBeNull();
    const blocked = await openLinkLimit(from("203.0.113.9"));
    expect(blocked?.status).toBe(429);
    expect(Number(blocked?.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await blocked!.json()).code).toBe("rate_limited");
  });

  it("counts each IP separately", async () => {
    for (let i = 0; i < OPEN_LINK_IP_LIMIT + 1; i++) await openLinkLimit(from("203.0.113.9"));
    expect(await openLinkLimit(from("198.51.100.4"))).toBeNull();
  });
});
