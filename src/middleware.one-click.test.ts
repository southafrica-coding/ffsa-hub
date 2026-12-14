import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Gmail/Yahoo POST the one-click URL with no cookies. If the middleware
// treated it as private it would build a Supabase client and redirect or 401.
const built = vi.hoisted(() => ({ n: 0 }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => {
    built.n += 1;
    throw new Error("public route must not build a Supabase client");
  },
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => {
    built.n += 1;
    throw new Error("public route must not build a Supabase client");
  },
}));

import { middleware } from "@/middleware";

describe("middleware: RFC 8058 one-click endpoint is public", () => {
  it("POST /api/unsubscribe/one-click passes through without auth", async () => {
    const res = await middleware(
      new NextRequest(new URL("/api/unsubscribe/one-click?token=x", "https://hub.test"), {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "List-Unsubscribe=One-Click",
      })
    );
    expect(res.headers.get("location")).toBeNull();
    expect(res.status).not.toBe(401);
    expect(built.n).toBe(0);
  });

  it("an unrelated /api path is still private", async () => {
    built.n = 0;
    await middleware(new NextRequest(new URL("/api/unsubscribe-admin", "https://hub.test"))).catch(() => null);
    expect(built.n).toBeGreaterThan(0);
  });

  it("POST /api/email/unsubscribe passes through without auth", async () => {
    built.n = 0;
    const res = await middleware(
      new NextRequest(new URL("/api/email/unsubscribe?t=x", "https://hub.test"), {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "List-Unsubscribe=One-Click",
      })
    );
    expect(res.headers.get("location")).toBeNull();
    expect(res.status).not.toBe(401);
    expect(built.n).toBe(0);
  });
});
