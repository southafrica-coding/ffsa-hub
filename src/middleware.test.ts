import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { createFakeSupabase, filterValue, measure } from "@/lib/testing/fake-supabase";

// The middleware's Supabase client is swapped for a fake whose session /
// Auth answers each test controls.
let current: ReturnType<typeof makeClient>;
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => {
    cookieClientsBuilt += 1;
    return current.client;
  },
}));
let cookieClientsBuilt = 0;

// The bearer path (phone app) builds a plain supabase-js client carrying the
// token. It is a separate fake, so a test can tell which path ran.
let bearer: ReturnType<typeof makeBearerClient>;
vi.mock("@supabase/supabase-js", () => ({
  createClient: (
    _url: string,
    _key: string,
    options: { global?: { headers?: Record<string, string> } }
  ) => {
    bearer.headersSent.push(options.global?.headers?.Authorization ?? null);
    return bearer.client;
  },
}));

import { middleware } from "@/middleware";
import { ACTIVITY_COOKIE, activityCookieValue, activityDay, resetMobileSeen } from "@/lib/user-activity";

function jwtFor(sub: string) {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${enc({ alg: "HS256" })}.${enc({ sub, role: "authenticated" })}.sig`;
}

function makeClient(opts: {
  token?: string | null; // access token in the cookie session
  validUserId?: string | null; // who the Auth server says the token belongs to
  inactive?: string[]; // user ids with is_active = false
  buyers?: string[]; // user ids with no users row (Store buyers)
  userRoles?: Record<string, string[]>; // user id -> user_roles names
  missioRoles?: Record<string, string[]>; // user id -> org_staff_roles (Missio org)
  failRead?: "user_roles" | "org_staff_roles"; // that read returns an error
  hulcRole?: boolean | "error"; // hulc_caller_has_role() for the caller
  latencyMs?: number;
}) {
  const fake = createFakeSupabase({
    latencyMs: opts.latencyMs,
    resolve: (q) => {
      if (q.table === "rpc:hulc_caller_has_role") {
        return opts.hulcRole === "error" ? { error: { message: "missing function" } } : { data: opts.hulcRole === true };
      }
      if (q.table === "users") {
        const id = filterValue(q, "eq", "id") as string;
        if ((opts.buyers ?? []).includes(id)) return { data: null };
        return { data: { is_active: !(opts.inactive ?? []).includes(id) } };
      }
      if (q.table === "user_roles" || q.table === "org_staff_roles") {
        if (opts.failRead === q.table) return { error: { message: "read failed" } };
        const id = filterValue(q, "eq", "user_id") as string;
        if (q.table === "user_roles") {
          return { data: (opts.userRoles?.[id] ?? []).map((name) => ({ roles: { name } })) };
        }
        // Only the Missio org's rows: the query must say so.
        if (filterValue(q, "eq", "organisations.slug") !== "missio") return { data: [] };
        return { data: (opts.missioRoles?.[id] ?? []).map((role) => ({ role, organisations: { slug: "missio" } })) };
      }
      return { data: [] };
    },
  });
  const sleep = () => new Promise((r) => setTimeout(r, opts.latencyMs ?? 0));
  const getUserCalls: Array<string | undefined> = [];
  fake.client.auth = {
    async getSession() {
      return { data: { session: opts.token ? { access_token: opts.token } : null }, error: null };
    },
    async getUser(jwt?: string) {
      getUserCalls.push(jwt);
      await sleep();
      const id = jwt && opts.validUserId ? opts.validUserId : null;
      return { data: { user: id ? { id } : null }, error: id ? null : { message: "no user" } };
    },
  };
  return { ...fake, getUserCalls };
}

// Token → user id, as the Auth server would answer for a bearer token.
function makeBearerClient(opts: { valid?: Record<string, string>; inactive?: string[] }) {
  const fake = createFakeSupabase({
    resolve: (q) => {
      if (q.table === "users") {
        const id = filterValue(q, "eq", "id") as string;
        return { data: { is_active: !(opts.inactive ?? []).includes(id) } };
      }
      return { data: [] };
    },
  });
  const getUserCalls: Array<string | undefined> = [];
  fake.client.auth = {
    async getUser(jwt?: string) {
      getUserCalls.push(jwt);
      const id = jwt ? opts.valid?.[jwt] : undefined;
      return { data: { user: id ? { id } : null }, error: id ? null : { message: "bad jwt" } };
    },
  };
  return { ...fake, getUserCalls, headersSent: [] as Array<string | null> };
}

const req = (path: string, headers: Record<string, string> = {}) =>
  new NextRequest(new URL(path, "https://hub.test"), { headers });
const location = (res: Response) => {
  const loc = res.headers.get("location");
  return loc ? new URL(loc) : null;
};

describe("middleware", () => {
  beforeEach(() => {
    current = makeClient({});
    bearer = makeBearerClient({});
    cookieClientsBuilt = 0;
  });

  it("public routes skip Supabase entirely", async () => {
    current = makeClient({ token: jwtFor("u1"), validUserId: "u1" });
    const res = await middleware(req("/e/some-event"));
    expect(location(res)).toBeNull();
    expect(current.getUserCalls).toHaveLength(0);
    expect(current.queries).toHaveLength(0);
  });

  it("no session → /login with the destination remembered", async () => {
    const res = await middleware(req("/finance"));
    const loc = location(res)!;
    expect(loc.pathname).toBe("/login");
    expect(loc.searchParams.get("redirect")).toBe("/finance");
  });

  it("keeps the query string on the login redirect and drops an unsafe path", async () => {
    const kept = location(await middleware(req("/departments/x?tab=budget")))!;
    expect(kept.pathname).toBe("/login");
    expect(kept.searchParams.get("redirect")).toBe("/departments/x?tab=budget");

    const dropped = location(await middleware(req("/%2F%2Fevil.com")))!;
    expect(dropped.pathname).toBe("/login");
    expect(dropped.searchParams.get("redirect")).toBeNull();

    const stripped = location(await middleware(req("/%09/evil.com")))!;
    expect(stripped.pathname).toBe("/login");
    expect(stripped.searchParams.get("redirect")).toBeNull();
  });

  describe("signed out: the whole destination, query included, goes in redirect and nothing else rides on /login", () => {
    const login = async (path: string) => {
      const res = await middleware(req(path));
      expect(res.status).toBe(307);
      return location(res)!;
    };

    it("?tab=feedback round-trips inside redirect", async () => {
      const loc = await login("/missio/sundays/volunteers?tab=feedback");
      expect(loc.pathname).toBe("/login");
      expect(loc.searchParams.get("redirect")).toBe("/missio/sundays/volunteers?tab=feedback");
      expect(loc.search).toBe("?redirect=%2Fmissio%2Fsundays%2Fvolunteers%3Ftab%3Dfeedback");
    });

    it("a multi-param query survives whole, in order", async () => {
      const loc = await login("/missio/sundays/volunteers?tab=feedback&sunday=2026-11-29&team=worship");
      expect(loc.searchParams.get("redirect")).toBe("/missio/sundays/volunteers?tab=feedback&sunday=2026-11-29&team=worship");
    });

    it("an encoded value survives encoded (%20, %26, %2B, %3D, a nested URL)", async () => {
      const q = "?q=hello%20world&amp=a%26b&plus=1%2B1&eq=x%3Dy&u=https%3A%2F%2Fexample.org%2Fa%3Fb%3Dc";
      const loc = await login(`/finance/reports${q}`);
      const redirect = loc.searchParams.get("redirect")!;
      expect(redirect).toBe(`/finance/reports${q}`);
      const back = new URL(redirect, "https://hub.test");
      expect(back.searchParams.get("q")).toBe("hello world");
      expect(back.searchParams.get("amp")).toBe("a&b");
      expect(back.searchParams.get("u")).toBe("https://example.org/a?b=c");
    });

    it("no stray params land on /login: only redirect, even when the query has error, redirect or tab", async () => {
      const loc = await login("/missio/sundays?tab=feedback&error=deactivated&redirect=/evil&x=1");
      expect([...loc.searchParams.keys()]).toEqual(["redirect"]);
      expect(loc.searchParams.get("redirect")).toBe("/missio/sundays?tab=feedback&error=deactivated&redirect=/evil&x=1");
      expect(loc.searchParams.get("tab")).toBeNull();
    });

    it("a path with no query is as before", async () => {
      const loc = await login("/finance");
      expect(loc.search).toBe("?redirect=%2Ffinance");
    });

    it("a browser navigation to an API route keeps its query too", async () => {
      const res = await middleware(req("/api/events/e1/attendees/export?format=csv&status=going", { accept: "text/html,application/xhtml+xml,*/*;q=0.8" }));
      const loc = location(res)!;
      expect(loc.pathname).toBe("/login");
      expect([...loc.searchParams.keys()]).toEqual(["redirect"]);
      expect(loc.searchParams.get("redirect")).toBe("/api/events/e1/attendees/export?format=csv&status=going");
    });
  });

  it("a token the Auth server rejects is treated as signed out", async () => {
    current = makeClient({ token: jwtFor("u1"), validUserId: null });
    expect(location(await middleware(req("/finance")))?.pathname).toBe("/login");
  });

  it("an active user passes through, with one is_active read for their own id", async () => {
    current = makeClient({ token: jwtFor("u1"), validUserId: "u1" });
    const res = await middleware(req("/finance"));
    expect(location(res)).toBeNull();
    expect(current.getUserCalls).toEqual([jwtFor("u1")]);
    expect(
      current.queries.filter((q) => q.table === "users").map((q) => filterValue(q, "eq", "id"))
    ).toEqual(["u1"]);
  });

  it("a deactivated user is sent to /login?error=deactivated", async () => {
    current = makeClient({ token: jwtFor("u1"), validUserId: "u1", inactive: ["u1"] });
    const loc = location(await middleware(req("/finance")))!;
    expect(loc.pathname).toBe("/login");
    expect(loc.searchParams.get("error")).toBe("deactivated");
  });

  it("decides on the Auth-validated user, never the token's own claim", async () => {
    // Token claims u-active, but Auth says it belongs to u-deactivated.
    current = makeClient({
      token: jwtFor("u-active"),
      validUserId: "u-deactivated",
      inactive: ["u-deactivated"],
    });
    const loc = location(await middleware(req("/finance")))!;
    expect(loc.searchParams.get("error")).toBe("deactivated");
    expect(current.queries.map((q) => filterValue(q, "eq", "id"))).toEqual([
      "u-active",
      "u-deactivated",
    ]);
  });

  it("signed-in users leave /login for /home when there is no return path", async () => {
    current = makeClient({ token: jwtFor("u1"), validUserId: "u1" });
    expect(location(await middleware(req("/login")))?.pathname).toBe("/home");

    const root = location(await middleware(req("/login?redirect=" + encodeURIComponent("/"))))!;
    expect(root.pathname).toBe("/home");
    expect(root.search).toBe("");

    const empty = location(await middleware(req("/login?redirect=")))!;
    expect(empty.pathname).toBe("/home");

    for (const unsafe of ["//evil.com", "/\\evil", "https://evil.com"]) {
      const loc = location(
        await middleware(req("/login?redirect=" + encodeURIComponent(unsafe)))
      )!;
      expect(loc.origin).toBe("https://hub.test");
      expect(loc.pathname).toBe("/home");
      expect(loc.searchParams.get("redirect")).toBeNull();
    }

    for (const loop of ["/login", "/login?redirect=/", "/login?redirect=/finance/projects"]) {
      const loc = location(
        await middleware(req("/login?redirect=" + encodeURIComponent(loop)))
      )!;
      expect(loc.pathname).toBe("/home");
      expect(loc.searchParams.get("redirect")).toBeNull();
    }
  });

  it("signed-in users on /login follow a safe internal redirect, query included", async () => {
    current = makeClient({ token: jwtFor("u1"), validUserId: "u1" });
    const loc = location(
      await middleware(
        req("/login?redirect=" + encodeURIComponent("/finance/projects?tab=open"))
      )
    )!;
    expect(loc.origin).toBe("https://hub.test");
    expect(loc.pathname).toBe("/finance/projects");
    expect(loc.searchParams.get("tab")).toBe("open");
    expect(loc.searchParams.get("redirect")).toBeNull();
  });

  it("a signed-in GET / redirects once to /home, and /home is not redirected again", async () => {
    current = makeClient({ token: jwtFor("u1"), validUserId: "u1" });
    const first = await middleware(req("/"));
    const loc = location(first)!;
    expect(first.status).toBe(307);
    expect(loc.origin).toBe("https://hub.test");
    expect(loc.pathname).toBe("/home");
    expect(loc.search).toBe("");

    const second = await middleware(req(`${loc.pathname}${loc.search}`));
    expect(second.status).toBe(200);
    expect(location(second)).toBeNull();
  });

  it("an anonymous visit to / reaches login with no redirect param", async () => {
    const loc = location(await middleware(req("/")))!;
    expect(loc.pathname).toBe("/login");
    expect(loc.searchParams.get("redirect")).toBeNull();
    expect(loc.search).toBe("");
  });

  describe("signed-in /login goes where the post-login rule says", () => {
    const signedIn = (extra: Parameters<typeof makeClient>[0] = {}) =>
      (current = makeClient({ token: jwtFor("u1"), validUserId: "u1", ...extra }));

    it("a non-staff pastor with no redirect goes to /missio with no query", async () => {
      signedIn({ missioRoles: { u1: ["pastor"] } });
      const res = await middleware(req("/login?x=1"));
      expect(res.status).toBe(307);
      const loc = location(res)!;
      expect(loc.pathname).toBe("/missio");
      expect(loc.search).toBe("");
    });

    it("follows a safe same-site ?redirect=, including a query on the destination", async () => {
      signedIn({ missioRoles: { u1: ["pastor"] } });
      const loc = location(await middleware(req("/login?redirect=/missio/sundays%3Ftab%3Dfeedback&x=1")))!;
      expect(loc.pathname).toBe("/missio/sundays");
      expect(loc.search).toBe("?tab=feedback");
      expect(loc.searchParams.has("redirect")).toBe(false);
      expect(loc.searchParams.has("x")).toBe(false);
    });

    it.each(["coach", "house_church_leader", "team_leader"])("a non-staff %s goes to /missio", async (role) => {
      signedIn({ userRoles: { u1: ["student"] }, missioRoles: { u1: [role] } });
      expect(location(await middleware(req("/login")))?.pathname).toBe("/missio");
    });

    it("staff go to /home, not Missio, even with a Missio role", async () => {
      signedIn({ userRoles: { u1: ["super_admin"] }, missioRoles: { u1: ["pastor"] } });
      expect(location(await middleware(req("/login")))?.pathname).toBe("/home");
    });

    it("someone with no Missio roles follows a safe ?redirect=/finance, with no leftover query", async () => {
      signedIn({ userRoles: { u1: ["student"] } });
      const loc = location(await middleware(req("/login?redirect=/finance")))!;
      expect(loc.pathname).toBe("/finance");
      expect(loc.search).toBe("");
    });

    it("an unsafe ?redirect= falls back to the Missio-first default (/home for everyone but Missio-only people), with no leftover ?redirect=", async () => {
      signedIn({ userRoles: { u1: ["student"] } });
      for (const value of ["//evil.com", "/\\evil.com", "https://evil.com", "%2F%2Fevil.com", "javascript:alert(1)"]) {
        const loc = location(await middleware(req(`/login?redirect=${value}`)))!;
        expect(loc.pathname).toBe("/home");
        expect(loc.search).toBe("");
        expect(loc.searchParams.has("redirect")).toBe(false);
      }
    });

    it("a ?redirect= to /api/* or /_next/* falls back to the default, with no leftover query", async () => {
      signedIn({ userRoles: { u1: ["student"] } });
      for (const value of [
        "/api/events/e1/attendees/export?format=csv",
        "/_next/static/chunk.js",
        "/%61pi",
        "/api%2Fevents",
        "/%5Fnext",
        "/API",
        "/_Next/static",
        "/Api/x",
        "/%2561pi",
      ]) {
        const loc = location(await middleware(req(`/login?redirect=${encodeURIComponent(value)}`)))!;
        expect(loc.pathname).toBe("/home");
        expect(loc.search).toBe("");
      }
    });

    it("a ?redirect= longer than 2048 characters falls back to the default", async () => {
      signedIn({ userRoles: { u1: ["student"] } });
      const over = `/${"a".repeat(2048)}`;
      const loc = location(await middleware(req(`/login?redirect=${encodeURIComponent(over)}`)))!;
      expect(loc.pathname).toBe("/home");
      expect(loc.search).toBe("");
    });

    it("admin-only or finance-only Missio people are not sent to Missio", async () => {
      signedIn({ missioRoles: { u1: ["admin", "finance"] } });
      expect(location(await middleware(req("/login")))?.pathname).toBe("/home");
    });

    it("a Store buyer still goes to the library when redirect is missing or unsafe, with no Missio read", async () => {
      signedIn({ buyers: ["u1"], missioRoles: { u1: ["pastor"] } });
      const loc = location(await middleware(req("/login?redirect=//evil.com")))!;
      expect(loc.pathname).toBe("/store/library");
      expect(loc.search).toBe("");
      expect(current.queries.some((q) => q.table === "org_staff_roles")).toBe(false);
    });

    it("a Store buyer follows a safe ?redirect= to a Store path", async () => {
      signedIn({ buyers: ["u1"] });
      const loc = location(await middleware(req("/login?redirect=/store/orders")))!;
      expect(loc.pathname).toBe("/store/orders");
      expect(loc.search).toBe("");
    });

    it("a Store buyer does not take a staff ?redirect= — goes to the library in one hop", async () => {
      signedIn({ buyers: ["u1"], missioRoles: { u1: ["pastor"] } });
      for (const value of ["/dashboard", "/finance", "/missio"]) {
        const loc = location(await middleware(req(`/login?redirect=${value}`)))!;
        expect(loc.pathname).toBe("/store/library");
        expect(loc.search).toBe("");
      }
      expect(current.queries.some((q) => q.table === "org_staff_roles")).toBe(false);
    });

    it("error=signout passes through, with no role reads", async () => {
      signedIn({ missioRoles: { u1: ["pastor"] } });
      const res = await middleware(req("/login?error=signout"));
      expect(location(res)).toBeNull();
      expect(current.queries.some((q) => q.table === "org_staff_roles" || q.table === "user_roles")).toBe(false);
    });

    it("a deactivated user still reaches /login, with no role reads", async () => {
      signedIn({ inactive: ["u1"], missioRoles: { u1: ["pastor"] } });
      expect(location(await middleware(req("/login")))).toBeNull();
      expect(current.queries.some((q) => q.table === "org_staff_roles")).toBe(false);
    });

    it.each(["user_roles", "org_staff_roles"] as const)("a failed %s read falls back to /home", async (failRead) => {
      signedIn({ failRead, missioRoles: { u1: ["pastor"] } });
      expect(location(await middleware(req("/login")))?.pathname).toBe("/home");
    });

    it("reads only the signed-in user's own rows, both at once", async () => {
      signedIn({ latencyMs: 25, missioRoles: { u1: ["pastor"] } });
      const { roundTrips } = await measure(25, () => middleware(req("/login")));
      // token + is_active in one trip, then the two role reads in a second.
      expect(roundTrips).toBe(2);
      const reads = current.queries.filter((q) => q.table === "user_roles" || q.table === "org_staff_roles");
      expect(reads).toHaveLength(2);
      for (const q of reads) expect(filterValue(q, "eq", "user_id")).toBe("u1");
    });

    it("a signed-out visit to /login is unchanged", async () => {
      current = makeClient({});
      const res = await middleware(req("/login"));
      expect(location(res)).toBeNull();
      expect(current.queries.some((q) => q.table === "org_staff_roles")).toBe(false);
    });
  });

  it("a signed-out visit to /login stays on /login", async () => {
    current = makeClient({});
    expect(location(await middleware(req("/login")))).toBeNull();
  });

  it("a cleared session can open /login?error=signout", async () => {
    current = makeClient({});
    const res = await middleware(req("/login?error=signout"));
    expect(location(res)).toBeNull();
  });

  it("a still-signed-in visit to /login?error=signout is not sent to the dashboard", async () => {
    current = makeClient({ token: jwtFor("u1"), validUserId: "u1" });
    const res = await middleware(req("/login?error=signout"));
    expect(location(res)).toBeNull();
  });

  it("POST /auth/sign-out is not refreshed or sent to the dashboard", async () => {
    current = makeClient({ token: jwtFor("u1"), validUserId: "u1" });
    const res = await middleware(
      new NextRequest(new URL("/auth/sign-out", "https://hub.test"), { method: "POST" })
    );
    expect(location(res)).toBeNull();
    expect(current.getUserCalls).toHaveLength(0);
  });

  it("deactivated users can still reach /login", async () => {
    current = makeClient({ token: jwtFor("u1"), validUserId: "u1", inactive: ["u1"] });
    expect(location(await middleware(req("/login")))).toBeNull();
  });

  it("checks the token and is_active in one round trip, not two", async () => {
    current = makeClient({ token: jwtFor("u1"), validUserId: "u1", latencyMs: 25 });
    const { roundTrips } = await measure(25, () => middleware(req("/finance")));
    expect(roundTrips).toBe(1);
  });
});

// ────────────────────────────────────────────────────────────
// /api/* without a session, and the phone app's bearer tokens
// ────────────────────────────────────────────────────────────

// What Next forwards to the route: the header names the middleware kept.
const forwardedHeaders = (res: Response) =>
  (res.headers.get("x-middleware-override-headers") ?? "").split(",").filter(Boolean);

describe("middleware: /api/* answers in JSON", () => {
  beforeEach(() => {
    current = makeClient({});
    bearer = makeBearerClient({});
    cookieClientsBuilt = 0;
  });

  it("fetch() with no session → 401 JSON, not a redirect", async () => {
    const res = await middleware(req("/api/people"));
    expect(res.status).toBe(401);
    expect(location(res)).toBeNull();
    expect(await res.json()).toMatchObject({ error: "unauthenticated" });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("a browser navigation to /api/* (Accept: text/html) still goes to /login", async () => {
    const res = await middleware(
      req("/api/events/e1/attendees/export", { accept: "text/html,application/xhtml+xml,*/*;q=0.8" })
    );
    const loc = location(res)!;
    expect(loc.pathname).toBe("/login");
    expect(loc.searchParams.get("redirect")).toBe("/api/events/e1/attendees/export");
  });

  it("a deactivated cookie user calling /api/* → 403 JSON", async () => {
    current = makeClient({ token: jwtFor("u1"), validUserId: "u1", inactive: ["u1"] });
    const res = await middleware(req("/api/people"));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "deactivated" });
  });

  it("an active cookie user calling /api/* passes through as before", async () => {
    current = makeClient({ token: jwtFor("u1"), validUserId: "u1" });
    const res = await middleware(req("/api/people"));
    expect(res.status).toBe(200);
    expect(location(res)).toBeNull();
  });

  it("pages keep their redirect even when the client asks for JSON", async () => {
    const res = await middleware(req("/finance", { accept: "application/json" }));
    expect(location(res)?.pathname).toBe("/login");
  });
});

describe("middleware: bearer tokens (phone app)", () => {
  const T1 = jwtFor("u1");

  beforeEach(() => {
    current = makeClient({});
    bearer = makeBearerClient({ valid: { [T1]: "u1" } });
    cookieClientsBuilt = 0;
  });

  it("valid + active → continues, with the token forwarded and no cookie work", async () => {
    const res = await middleware(req("/api/me", { authorization: `Bearer ${T1}` }));
    expect(res.status).toBe(200);
    expect(location(res)).toBeNull();
    expect(bearer.getUserCalls).toEqual([T1]);
    expect(bearer.headersSent).toEqual([`Bearer ${T1}`]);
    // is_active read once, for the validated user, with the bearer client.
    expect(
      bearer.queries.filter((q) => q.table === "users").map((q) => filterValue(q, "eq", "id"))
    ).toEqual(["u1"]);
    expect(cookieClientsBuilt).toBe(0);
    expect(forwardedHeaders(res)).toContain("authorization");
  });

  it("invalid or expired token → 401 JSON", async () => {
    const res = await middleware(req("/api/me", { authorization: `Bearer ${jwtFor("nobody")}` }));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: "unauthenticated" });
  });

  it("malformed token → 401 JSON without asking the Auth server", async () => {
    const res = await middleware(req("/api/me", { authorization: "Bearer not-a-jwt" }));
    expect(res.status).toBe(401);
    expect(bearer.getUserCalls).toHaveLength(0);
  });

  it("a browser-style Accept header never turns a bad bearer into a redirect", async () => {
    const res = await middleware(
      req("/api/me", { authorization: "Bearer junk", accept: "text/html" })
    );
    expect(res.status).toBe(401);
    expect(location(res)).toBeNull();
  });

  it("deactivated → 403 JSON", async () => {
    bearer = makeBearerClient({ valid: { [T1]: "u1" }, inactive: ["u1"] });
    const res = await middleware(req("/api/me", { authorization: `Bearer ${T1}` }));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "deactivated" });
  });

  it("decides on the Auth-validated user, never the token's own claim", async () => {
    const lying = jwtFor("u-active");
    bearer = makeBearerClient({ valid: { [lying]: "u-off" }, inactive: ["u-off"] });
    const res = await middleware(req("/api/me", { authorization: `Bearer ${lying}` }));
    expect(res.status).toBe(403);
  });

  it("bearer wins over cookies: a bad bearer is 401 even with a good cookie session", async () => {
    current = makeClient({ token: jwtFor("u2"), validUserId: "u2" });
    const res = await middleware(req("/api/me", { authorization: "Bearer junk" }));
    expect(res.status).toBe(401);
    expect(cookieClientsBuilt).toBe(0);
  });

  it("a bearer never authenticates a page: no cookie → /login, and the header is dropped", async () => {
    const res = await middleware(req("/finance", { authorization: `Bearer ${T1}` }));
    expect(location(res)?.pathname).toBe("/login");
    expect(bearer.getUserCalls).toHaveLength(0);
  });

  it("a page with a cookie session renders as the cookie user, with the bearer stripped", async () => {
    current = makeClient({ token: jwtFor("u2"), validUserId: "u2" });
    const res = await middleware(req("/finance", { authorization: `Bearer ${T1}` }));
    expect(location(res)).toBeNull();
    expect(forwardedHeaders(res)).not.toContain("authorization");
  });

  it("public pages also have the bearer stripped", async () => {
    const res = await middleware(req("/e/some-event", { authorization: `Bearer ${T1}` }));
    expect(forwardedHeaders(res)).not.toContain("authorization");
  });

  it("public /api routes are untouched: cron keeps its own Bearer secret", async () => {
    const res = await middleware(req("/api/cron/send-scheduled", { authorization: "Bearer cron-secret" }));
    expect(res.status).toBe(200);
    expect(bearer.getUserCalls).toHaveLength(0);
    expect(current.queries).toHaveLength(0);
  });

  it("cron keeps the pg_cron drip token header untouched too", async () => {
    const res = await middleware(req("/api/cron/send-scheduled", { authorization: `Drip 1.${"a".repeat(64)}` }));
    expect(res.status).toBe(200);
    expect(location(res)).toBeNull();
    expect(bearer.getUserCalls).toHaveLength(0);
    expect(current.getUserCalls).toHaveLength(0);
  });

  it("Missio connect is public, and the neighbouring paths stay signed-in", async () => {
    const card = await middleware(req("/connect/missio"));
    expect(location(card)).toBeNull();
    expect(card.status).toBe(200);
    expect(current.getUserCalls).toHaveLength(0);

    const submit = await middleware(
      new NextRequest(new URL("/api/missio/connect", "https://hub.test"), { method: "POST" })
    );
    expect(submit.status).toBe(200);
    expect(location(submit)).toBeNull();
    expect(current.getUserCalls).toHaveLength(0);

    expect(location(await middleware(req("/connect")))?.pathname).toBe("/login");
    expect(location(await middleware(req("/connect/other")))?.pathname).toBe("/login");
    expect(location(await middleware(req("/connect/missio-extra")))?.pathname).toBe("/login");

    const followUp = await middleware(req("/api/missio/follow-up"));
    expect(followUp.status).toBe(401);
    expect(await followUp.json()).toMatchObject({ error: "unauthenticated" });
    const people = await middleware(req("/api/missio/people"));
    expect(people.status).toBe(401);
    const prefix = await middleware(req("/api/missio/connectivity"));
    expect(prefix.status).toBe(401);
  });

  it("the Missio WhatsApp webhook is public, and nothing else under /api/missio or /api/webhooks is", async () => {
    const hook = await middleware(
      new NextRequest(new URL("/api/webhooks/missio/whatsapp", "https://hub.test"), { method: "POST" })
    );
    expect(hook.status).toBe(200);
    expect(location(hook)).toBeNull();
    expect(current.getUserCalls).toHaveLength(0);

    expect((await middleware(req("/api/missio/whatsapp"))).status).toBe(401);
    expect((await middleware(req("/api/missio/whatsapp/send"))).status).toBe(401);
    expect((await middleware(req("/api/webhooks/missio"))).status).toBe(401);
    expect((await middleware(req("/api/webhooks/missio/whatsapp-extra"))).status).toBe(401);
    expect(location(await middleware(req("/missio/whatsapp")))?.pathname).toBe("/login");
  });

  it("/.well-known is public", async () => {
    const res = await middleware(req("/.well-known/apple-app-site-association"));
    expect(location(res)).toBeNull();
    expect(res.status).toBe(200);
    expect(current.getUserCalls).toHaveLength(0);
  });
  it("only the /alarm manifest is public; /alarm itself still signs in", async () => {
    const res = await middleware(req("/alarm.webmanifest"));
    expect(location(res)).toBeNull();
    expect(res.status).toBe(200);
    expect(location(await middleware(req("/alarm")))?.pathname).toBe("/login");
    expect(location(await middleware(req("/alarm.webmanifest-x")))?.pathname).toBe("/login");
  });
});

describe("middleware: daily activity (DAU / WAU)", () => {
  const rpcCalls = (c: { queries: Array<{ table: string; rpc?: { args: unknown } }> }) =>
    c.queries.filter((q) => q.table === "rpc:record_user_activity");
  const flush = () => new Promise((r) => setTimeout(r, 0));

  beforeEach(() => {
    current = makeClient({ token: jwtFor("u1"), validUserId: "u1" });
    bearer = makeBearerClient({ valid: { [jwtFor("u1")]: "u1" } });
    cookieClientsBuilt = 0;
    resetMobileSeen();
  });

  it("first page view of the day records once and sets the throttle cookie", async () => {
    const res = await middleware(req("/finance"));
    await flush();
    expect(rpcCalls(current)).toHaveLength(1);
    expect(rpcCalls(current)[0].rpc?.args).toEqual({ p_platform: "web" });
    expect(res.cookies.get(ACTIVITY_COOKIE)?.value).toBe(activityCookieValue("u1", activityDay()));
  });

  it("does not record again while the cookie is current", async () => {
    const cookie = `${ACTIVITY_COOKIE}=${activityCookieValue("u1", activityDay())}`;
    const res = await middleware(req("/finance", { cookie }));
    await flush();
    expect(rpcCalls(current)).toHaveLength(0);
    expect(res.cookies.get(ACTIVITY_COOKIE)).toBeUndefined();
  });

  it("another user on the same browser is recorded", async () => {
    const cookie = `${ACTIVITY_COOKIE}=${activityCookieValue("someone-else", activityDay())}`;
    await middleware(req("/finance", { cookie }));
    await flush();
    expect(rpcCalls(current)).toHaveLength(1);
  });

  it("prefetches, public routes and signed-out visits are not counted", async () => {
    await middleware(req("/finance", { "next-router-prefetch": "1" }));
    await middleware(req("/e/some-event"));
    current = makeClient({});
    await middleware(req("/finance"));
    await flush();
    expect(rpcCalls(current)).toHaveLength(0);
  });

  it("a failing write never breaks the request", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (current.client as any).rpc = () => Promise.reject(new Error("db down"));
    const res = await middleware(req("/finance"));
    await flush();
    expect(res.status).toBe(200);
  });

  it("the phone app is recorded as mobile, once per day per instance", async () => {
    const headers = { authorization: `Bearer ${jwtFor("u1")}` };
    await middleware(req("/api/me", headers));
    await middleware(req("/api/me", headers));
    await flush();
    expect(rpcCalls(bearer)).toHaveLength(1);
    expect(rpcCalls(bearer)[0].rpc?.args).toEqual({ p_platform: "mobile" });
  });
});

describe("middleware: HULC Follow-up", () => {
  const FOLLOW_UP = "/departments/hulk/follow-up";
  const signedIn = (extra: Parameters<typeof makeClient>[0] = {}) =>
    (current = makeClient({ token: jwtFor("u1"), validUserId: "u1", ...extra }));
  const hulcRpcCalls = () => current.queries.filter((q) => q.table === "rpc:hulc_caller_has_role");

  beforeEach(() => {
    bearer = makeBearerClient({});
    cookieClientsBuilt = 0;
  });
  afterEach(() => vi.unstubAllEnvs());

  it("only the HULC service worker and manifest are public static files (exact paths)", async () => {
    current = makeClient({});
    for (const path of ["/hulc-sw.js", "/hulc.webmanifest"]) {
      const res = await middleware(req(path));
      expect(location(res)).toBeNull();
      expect(res.status).not.toBe(401);
    }
    expect(current.queries).toHaveLength(0);
    // Not prefixes, not neighbours, not other methods of getting around the exact match.
    for (const path of ["/hulc-sw.js/x", "/hulc-sw.jsx", "/hulc.webmanifest/x", "/hulc", "/hulc/anything", "/hulc-sw", "/HULC-SW.JS", "/hulc-sw.js.map"]) {
      expect(location(await middleware(req(path)))?.pathname, path).toBe("/login");
    }
    expect((await middleware(req("/api/hulc-sw.js"))).status).toBe(401);
  });

  it("the public HULC card and submit skip Supabase; other /connect paths do not", async () => {
    current = makeClient({});
    for (const path of ["/connect/hulc/tok_abcdefghijklmnop", "/connect/hulc"]) {
      const res = await middleware(req(path));
      expect(location(res)).toBeNull();
    }
    const api = await middleware(new NextRequest(new URL("/api/hulc/connect", "https://hub.test"), { method: "POST" }));
    expect(location(api)).toBeNull();
    expect(api.status).not.toBe(401);
    expect(current.queries).toHaveLength(0);
    expect(location(await middleware(req("/connect/hulcx")))?.pathname).toBe("/login");
    expect((await middleware(req("/api/hulc/nights"))).status).toBe(401);
  });

  describe("flag off (default)", () => {
    it("a HULC-role-only person lands where they did before, with no HULC read", async () => {
      signedIn({ hulcRole: true });
      expect(location(await middleware(req("/login")))!.pathname).toBe("/home");
      expect(location(await middleware(req("/")))!.pathname).toBe("/home");
      expect(location(await middleware(req("/home")))).toBeNull();
      expect(hulcRpcCalls()).toHaveLength(0);
    });

    it("'TRUE' is not on", async () => {
      vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "TRUE");
      signedIn({ hulcRole: true });
      expect(location(await middleware(req("/login")))!.pathname).toBe("/home");
      expect(hulcRpcCalls()).toHaveLength(0);
    });
  });

  describe("flag on", () => {
    beforeEach(() => vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true"));

    it("a HULC-role-only person goes to Follow-up from /login, / and /home", async () => {
      for (const path of ["/login", "/", "/home"]) {
        signedIn({ hulcRole: true });
        const loc = location(await middleware(req(path)))!;
        expect(loc.pathname).toBe(FOLLOW_UP);
        expect(loc.search).toBe("");
      }
    });

    it("HULC comes before Missio for someone with both", async () => {
      signedIn({ hulcRole: true, missioRoles: { u1: ["pastor"] } });
      expect(location(await middleware(req("/login")))!.pathname).toBe(FOLLOW_UP);
    });

    it("FFSA staff with a HULC role keep /home", async () => {
      signedIn({ hulcRole: true, userRoles: { u1: ["admin"] } });
      expect(location(await middleware(req("/login")))!.pathname).toBe("/home");
      signedIn({ hulcRole: true, userRoles: { u1: ["admin"] } });
      expect(location(await middleware(req("/home")))).toBeNull();
    });

    it("no HULC role, or a failed read, changes nothing", async () => {
      signedIn({ hulcRole: false });
      expect(location(await middleware(req("/login")))!.pathname).toBe("/home");
      signedIn({ hulcRole: "error" });
      expect(location(await middleware(req("/login")))!.pathname).toBe("/home");
      signedIn({ hulcRole: "error" });
      expect(location(await middleware(req("/home")))).toBeNull();
      signedIn({ hulcRole: true, failRead: "user_roles" });
      expect(location(await middleware(req("/login")))!.pathname).toBe("/home");
    });

    it("/ and /home keep reads light: HULC rpc first, user_roles only when it says yes, never Missio", async () => {
      signedIn({ hulcRole: false });
      expect(location(await middleware(req("/home")))).toBeNull();
      expect(hulcRpcCalls()).toHaveLength(1);
      expect(current.queries.some((q) => q.table === "user_roles")).toBe(false);
      expect(current.queries.some((q) => q.table === "org_staff_roles")).toBe(false);

      signedIn({ hulcRole: true });
      expect(location(await middleware(req("/home")))!.pathname).toBe(FOLLOW_UP);
      expect(current.queries.some((q) => q.table === "user_roles")).toBe(true);
      expect(current.queries.some((q) => q.table === "org_staff_roles")).toBe(false);

      signedIn({ hulcRole: true, failRead: "user_roles" });
      expect(location(await middleware(req("/home")))).toBeNull();
    });

    it("a remembered destination still wins on /login", async () => {
      signedIn({ hulcRole: true });
      const loc = location(await middleware(req("/login?redirect=%2Fdepartments%2Fhulk%2Ffollow-up%2Fnights")))!;
      expect(loc.pathname).toBe("/departments/hulk/follow-up/nights");
    });

    it("Store buyers are not sent to Follow-up", async () => {
      signedIn({ buyers: ["u1"], hulcRole: true });
      expect(location(await middleware(req("/")))!.pathname).toBe("/store/library");
    });
  });

  it("a Store buyer asking for /store/admin goes to the library in one hop", async () => {
    signedIn({ buyers: ["u1"] });
    expect(location(await middleware(req("/login?redirect=%2Fstore%2Fadmin%2Forders")))!.pathname).toBe("/store/library");
    signedIn({ buyers: ["u1"] });
    expect(location(await middleware(req("/login?redirect=%2Fstore%2Fitems%2F1")))!.pathname).toBe("/store/items/1");
  });

  it("an encoded or upper-case /login is not followed back to", async () => {
    for (const redirect of ["/LOGIN", "/%6Cogin", "/Auth/callback", "/%2561uth/x"]) {
      signedIn({});
      const loc = location(await middleware(req(`/login?redirect=${encodeURIComponent(redirect)}`)))!;
      expect(loc.pathname).toBe("/home");
    }
  });
});
