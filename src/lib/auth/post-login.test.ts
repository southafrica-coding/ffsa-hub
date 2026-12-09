import { describe, expect, it, vi } from "vitest";
import { MISSIO_SUNDAYS_ACCESS_ROLES } from "@/components/missio/access";
import {
  FFSA_LANDING_ROLES,
  MISSIO_OPENER_ROLES,
  readMissioRoleNames,
  resolvePostLoginPath,
  resolvePostLoginTarget,
  safePostLoginRedirect,
} from "./post-login";
import { SAFE_REDIRECT_MAX_LENGTH } from "@/lib/safe-redirect";

describe("resolvePostLoginPath", () => {
  const cases: Array<[string, string[], string[] | null, string]> = [
    ["FFSA staff only", ["staff"], [], "/dashboard"],
    ["FFSA admin who is also a Missio pastor", ["admin"], ["pastor"], "/dashboard"],
    ["FFSA team_leader with no Missio role", ["team_leader"], [], "/dashboard"],
    ["Missio pastor, self-service only", ["self_service"], ["pastor"], "/missio"],
    ["Missio coach, no FFSA role", [], ["coach"], "/missio"],
    ["Missio house church leader", ["community_member"], ["house_church_leader"], "/missio"],
    ["Missio team leader (Sundays only)", ["student"], ["team_leader"], "/missio"],
    ["Missio admin alone", ["self_service"], ["admin"], "/profile"],
    ["Missio finance alone", ["self_service"], ["finance"], "/profile"],
    ["Missio admin + pastor", [], ["admin", "pastor"], "/missio"],
    ["self-service, no Missio", ["self_service"], [], "/profile"],
    ["no roles at all", [], [], "/profile"],
    ["Missio read failed, staff", ["staff"], null, "/dashboard"],
    ["Missio read failed, not staff", ["self_service"], null, "/profile"],
    // Not in the nine-name list today, so unchanged: /profile unless Missio.
    ["ministry_leader (not a landing role)", ["ministry_leader"], [], "/profile"],
  ];

  for (const [label, roleNames, missioRoles, expected] of cases) {
    it(`${label} -> ${expected}`, () => {
      expect(resolvePostLoginPath({ roleNames, missioRoles })).toBe(expected);
    });
  }

  it("treats missing inputs as no roles", () => {
    expect(resolvePostLoginPath({ roleNames: null, missioRoles: undefined })).toBe("/profile");
  });

  it("ignores non-string role entries instead of throwing", () => {
    expect(() =>
      resolvePostLoginPath({
        roleNames: [null, undefined, 1, { name: "staff" }, "staff"],
        missioRoles: [null, undefined, "coach"],
      })
    ).not.toThrow();
    expect(
      resolvePostLoginPath({
        roleNames: [null, undefined, 1, { name: "staff" }],
        missioRoles: [null, "pastor"],
      })
    ).toBe("/missio");
    expect(
      resolvePostLoginPath({
        roleNames: ["staff", null],
        missioRoles: [undefined],
      })
    ).toBe("/dashboard");
  });

  it("keeps the nine FFSA landing roles the login page always used", () => {
    expect([...FFSA_LANDING_ROLES]).toEqual([
      "super_admin",
      "admin",
      "events_admin",
      "program_leader",
      "team_leader",
      "staff",
      "finance_admin",
      "comms_admin",
      "mission_leader",
    ]);
  });

  it("opens Missio for exactly the roles the Missio shell lets in", () => {
    expect([...MISSIO_OPENER_ROLES].sort()).toEqual([...MISSIO_SUNDAYS_ACCESS_ROLES].sort());
  });
});

function fakeClient(result: { data?: unknown; error?: unknown } | Error) {
  const calls: Array<[string, ...unknown[]]> = [];
  const query = {
    select: (...args: unknown[]) => (calls.push(["select", ...args]), query),
    eq: (...args: unknown[]) => {
      calls.push(["eq", ...args]);
      if (calls.filter((c) => c[0] === "eq").length === 2) {
        if (result instanceof Error) return Promise.reject(result);
        return Promise.resolve(result);
      }
      return query;
    },
  };
  const from = vi.fn((table: string) => (calls.push(["from", table]), query));
  return { client: { from }, calls };
}

describe("readMissioRoleNames", () => {
  it("reads the caller's Missio rows and de-duplicates", async () => {
    const { client, calls } = fakeClient({ data: [{ role: "pastor" }, { role: "pastor" }, { role: "coach" }], error: null });
    await expect(readMissioRoleNames(client, "user-1")).resolves.toEqual(["pastor", "coach"]);
    expect(calls).toContainEqual(["from", "org_staff_roles"]);
    expect(calls).toContainEqual(["eq", "user_id", "user-1"]);
    expect(calls).toContainEqual(["eq", "organisations.slug", "missio"]);
  });

  it("returns null when the read errors or throws", async () => {
    await expect(readMissioRoleNames(fakeClient({ data: null, error: { message: "x" } }).client, "u")).resolves.toBeNull();
    await expect(readMissioRoleNames(fakeClient(new Error("network")).client, "u")).resolves.toBeNull();
  });

  it("returns no roles without a user id", async () => {
    const { client } = fakeClient({ data: [{ role: "pastor" }] });
    await expect(readMissioRoleNames(client, "")).resolves.toEqual([]);
    expect(client.from).not.toHaveBeenCalled();
  });
});

describe("resolvePostLoginTarget (the redirect the middleware remembered)", () => {
  it.each(["/dashboard", "/missio", "/profile"] as const)("no redirect: the role-based default %s stands", (fallback) => {
    for (const value of [null, undefined, "", 5, ["/x"]]) expect(resolvePostLoginTarget(value, fallback)).toBe(fallback);
  });

  it("takes a same-site path with its query, and keeps an encoded query as it was", () => {
    expect(resolvePostLoginTarget("/missio/sundays/volunteers?tab=feedback", "/missio")).toBe("/missio/sundays/volunteers?tab=feedback");
    expect(resolvePostLoginTarget("/x?tab=a&sunday=2026-11-29&q=a%20b%26c", "/dashboard")).toBe("/x?tab=a&sunday=2026-11-29&q=a%20b%26c");
  });

  it.each([
    "//evil.com",
    "/\\evil.com",
    "https://evil.com",
    "http://evil.com/x",
    "%2F%2Fevil.com",
    "%2f%2fevil.com",
    "javascript:alert(1)",
    "/%2F%2Fevil.com",
    "/%252F%252Fevil.com",
    "/.//evil.com",
    "evil.com",
    "profile",
  ])("open-redirect payload %j falls back to the Missio-first default", (value) => {
    expect(resolvePostLoginTarget(value, "/missio")).toBe("/missio");
    expect(resolvePostLoginTarget(value, "/dashboard")).toBe("/dashboard");
  });

  it("never loops back to /login or /auth", () => {
    for (const value of ["/login", "/login?redirect=/x", "/login/", "/auth/callback?next=/x", "/auth"]) {
      expect(resolvePostLoginTarget(value, "/missio")).toBe("/missio");
    }
    expect(resolvePostLoginTarget("/loginx", "/missio")).toBe("/loginx");
  });
});

describe("safePostLoginRedirect", () => {
  it("returns a same-site path, or null when the value is missing, unsafe, or would loop", () => {
    expect(safePostLoginRedirect("/finance")).toBe("/finance");
    expect(safePostLoginRedirect("/missio/sundays?tab=feedback")).toBe("/missio/sundays?tab=feedback");
    expect(safePostLoginRedirect(null)).toBeNull();
    expect(safePostLoginRedirect("//evil.com")).toBeNull();
    expect(safePostLoginRedirect("/login")).toBeNull();
    expect(safePostLoginRedirect("/auth/callback")).toBeNull();
  });

  it("rejects /api/* and /_next/* and falls back through resolvePostLoginTarget", () => {
    for (const value of ["/api", "/api/", "/api/events/e1/attendees/export", "/api/events/e1/attendees/export?format=csv", "/_next", "/_next/static/chunk.js"]) {
      expect(safePostLoginRedirect(value)).toBeNull();
      expect(resolvePostLoginTarget(value, "/missio")).toBe("/missio");
      expect(resolvePostLoginTarget(value, "/dashboard")).toBe("/dashboard");
    }
    expect(safePostLoginRedirect("/apprentice")).toBe("/apprentice");
    expect(safePostLoginRedirect("/next")).toBe("/next");
    expect(safePostLoginRedirect("/nextsteps")).toBe("/nextsteps");
  });

  it("rejects encoded and mixed-case /api and /_next targets, including double encoding", () => {
    const rejected = [
      "/%61pi",
      "/%61pi/events",
      "/api%2Fevents",
      "/api%2fevents",
      "/%5Fnext",
      "/%5Fnext/static",
      "/_next%2Fstatic",
      "/API",
      "/API/events",
      "/_Next/static",
      "/Api/x",
      "/%2561pi",
      "/%2561pi/events",
      "/%255Fnext",
      "/%255Fnext/static",
    ];
    for (const value of rejected) {
      expect(safePostLoginRedirect(value), value).toBeNull();
      expect(resolvePostLoginTarget(value, "/missio"), value).toBe("/missio");
      expect(resolvePostLoginTarget(value, "/dashboard"), value).toBe("/dashboard");
    }
    expect(safePostLoginRedirect("/apprentice")).toBe("/apprentice");
    expect(safePostLoginRedirect("/next")).toBe("/next");
    expect(safePostLoginRedirect("/nextsteps")).toBe("/nextsteps");
  });

  it("falls back when the path cannot be decoded", () => {
    expect(safePostLoginRedirect("/finance%ZZ")).toBeNull();
    expect(resolvePostLoginTarget("/finance%", "/dashboard")).toBe("/dashboard");
  });

  it(`rejects a ?redirect= longer than ${2048} characters and keeps one at the cap`, () => {
    const atCap = `/${"a".repeat(SAFE_REDIRECT_MAX_LENGTH - 1)}`;
    const over = `/${"a".repeat(SAFE_REDIRECT_MAX_LENGTH)}`;
    expect(atCap).toHaveLength(SAFE_REDIRECT_MAX_LENGTH);
    expect(over).toHaveLength(SAFE_REDIRECT_MAX_LENGTH + 1);
    expect(safePostLoginRedirect(atCap)).toBe(atCap);
    expect(safePostLoginRedirect(over)).toBeNull();
    expect(resolvePostLoginTarget(over, "/dashboard")).toBe("/dashboard");
  });
});
