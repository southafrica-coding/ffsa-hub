import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  error: null as { message: string } | null,
  scopes: [] as string[],
  hulcRole: true as boolean | "throw",
  rpcCalls: [] as string[],
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: (
    _url: string,
    _key: string,
    options: {
      cookies: {
        setAll: (cookies: Array<{ name: string; value: string; options?: object }>) => void;
      };
    }
  ) => ({
    rpc: async (name: string) => {
      state.rpcCalls.push(name);
      if (state.hulcRole === "throw") throw new Error("down");
      return { data: state.hulcRole, error: null };
    },
    auth: {
      signOut: async (opts?: { scope?: string }) => {
        const scope = opts?.scope ?? "global";
        state.scopes.push(scope);
        // A failed global revoke leaves the cookies. The local retry clears them.
        if (scope === "local" || !state.error) {
          options.cookies.setAll([
            { name: "sb-access-token", value: "", options: { path: "/", maxAge: 0 } },
          ]);
        }
        return { error: scope === "local" ? null : state.error };
      },
    },
  }),
}));

import { POST } from "./route";

function post(cookie?: string) {
  return new NextRequest("https://hub.test/auth/sign-out", {
    method: "POST",
    headers: cookie ? { cookie } : undefined,
  });
}

describe("POST /auth/sign-out", () => {
  beforeEach(() => {
    state.error = null;
    state.scopes = [];
    state.hulcRole = true;
    state.rpcCalls = [];
  });
  afterEach(() => vi.unstubAllEnvs());

  it("clears the session cookie and redirects to /login", async () => {
    const res = await POST(post());
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get("location") ?? "").pathname).toBe("/login");
    expect(res.cookies.get("sb-access-token")?.value).toBe("");
    expect(state.scopes).toEqual(["global"]);
  });

  it("on failure, clears sb-* cookies locally and redirects to /login?error=signout", async () => {
    state.error = { message: "network" };
    const res = await POST(post("sb-ref-auth-token=secret; sb-ref-auth-token.0=chunk; theme=light"));
    expect(res.status).toBe(303);
    const loc = new URL(res.headers.get("location") ?? "");
    expect(loc.pathname).toBe("/login");
    expect(loc.searchParams.get("error")).toBe("signout");
    expect(state.scopes).toEqual(["global", "local"]);
    expect(res.cookies.get("sb-access-token")?.value).toBe("");
    expect(res.cookies.get("sb-ref-auth-token")?.value).toBe("");
    expect(res.cookies.get("sb-ref-auth-token.0")?.value).toBe("");
    expect(res.cookies.get("theme")).toBeUndefined();
  });

  describe("Clear-Site-Data for HULC volunteers (delta 3, B)", () => {
    it("flag off (the default): no header and no HULC read at all", async () => {
      const res = await POST(post());
      expect(res.headers.get("clear-site-data")).toBeNull();
      expect(state.rpcCalls).toEqual([]);
    });

    it('flag on and a live HULC role: "cache" and "storage", not "cookies"; the sign-out still works', async () => {
      vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true");
      const res = await POST(post());
      expect(res.headers.get("clear-site-data")).toBe('"cache", "storage"');
      expect(res.status).toBe(303);
      expect(res.cookies.get("sb-access-token")?.value).toBe("");
      expect(state.rpcCalls).toEqual(["hulc_caller_has_role"]);
    });

    it("also on the failed-revoke path", async () => {
      vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true");
      state.error = { message: "network" };
      const res = await POST(post("sb-ref-auth-token=secret"));
      expect(res.headers.get("clear-site-data")).toBe('"cache", "storage"');
      expect(new URL(res.headers.get("location") ?? "").searchParams.get("error")).toBe("signout");
    });

    it("flag on but no HULC role, or the read fails: no header, and the sign-out is not blocked", async () => {
      vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true");
      state.hulcRole = false;
      expect((await POST(post())).headers.get("clear-site-data")).toBeNull();
      state.hulcRole = "throw";
      const res = await POST(post());
      expect(res.headers.get("clear-site-data")).toBeNull();
      expect(res.status).toBe(303);
      expect(state.scopes.at(-1)).toBe("global");
    });
  });
});
