import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/testing/fake-supabase";
import { callerHasLiveHulcRole, grantsCoverCampus, liveGrants, readHulcViewer } from "./viewer";
import type { RoleRow } from "./store";

const NOW = Date.parse("2026-12-02T19:00:00Z");
const row = (over: Partial<RoleRow>): RoleRow =>
  ({ role: "host", scope_type: "campus", region_id: null, campus_id: "c1", expires_at: null, revoked_at: null, ...over }) as RoleRow;

afterEach(() => vi.unstubAllEnvs());

describe("HULC viewer", () => {
  it("live grants drop revoked and expired rows (host access ends)", () => {
    const grants = liveGrants(
      [
        row({ role: "captain" }),
        row({ role: "host", expires_at: "2026-12-01T00:00:00Z" }),
        row({ role: "host", expires_at: "2026-12-09T00:00:00Z" }),
        row({ role: "core_team", revoked_at: "2026-11-01T00:00:00Z" }),
      ],
      NOW
    );
    expect(grants.map((g) => [g.role, g.expiresAt])).toEqual([
      ["captain", null],
      ["host", "2026-12-09T00:00:00Z"],
    ]);
  });

  it("scopeId is the region for region grants, the campus for campus grants, null nationally", () => {
    const grants = liveGrants(
      [
        row({ role: "captain", scope_type: "region", region_id: "r1", campus_id: null }),
        row({ role: "core_team" }),
        row({ role: "national_admin", scope_type: "national", campus_id: null }),
      ],
      NOW
    );
    expect(grants.map((g) => g.scopeId)).toEqual(["r1", "c1", null]);
  });

  it("a grant covers a campus nationally, by region, or for that campus", () => {
    const campus = { id: "c1", region_id: "r1" };
    const g = (scopeType: "national" | "region" | "campus", scopeId: string | null) => [{ role: "captain" as const, scopeType, scopeId, expiresAt: null }];
    expect(grantsCoverCampus(g("national", null), campus, ["captain"])).toBe(true);
    expect(grantsCoverCampus(g("region", "r1"), campus, ["captain"])).toBe(true);
    expect(grantsCoverCampus(g("region", "r2"), campus, ["captain"])).toBe(false);
    expect(grantsCoverCampus(g("campus", "c2"), campus, ["captain"])).toBe(false);
    expect(grantsCoverCampus(g("campus", "c1"), campus, ["host"])).toBe(false);
  });

  it("is off, with no reads, unless the flag is exactly 'true'", async () => {
    const fake = createFakeSupabase({ resolve: () => ({ data: true }) });
    expect(await readHulcViewer(fake.client, "u1")).toMatchObject({ canUseHulcFollowUp: false, grants: [] });
    expect(await callerHasLiveHulcRole(fake.client)).toBe(false);
    expect(fake.queries).toHaveLength(0);
  });

  it("fails closed when the reads fail", async () => {
    vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true");
  vi.stubEnv("HULC_AGREEMENT_REQUIRED", "false"); // the gate is on by default; these tests are not about it
    const fake = createFakeSupabase({ resolve: () => ({ error: { message: "nope" } }) });
    expect(await readHulcViewer(fake.client, "u1")).toMatchObject({ canUseHulcFollowUp: false, isFfsaAdmin: false, grants: [] });
    expect(await callerHasLiveHulcRole(fake.client)).toBe(false);
  });

  it("an FFSA admin with no grants may use Follow-up", async () => {
    vi.stubEnv("HULC_FOLLOW_UP_ENABLED", "true");
    const fake = createFakeSupabase({ resolve: (q) => (q.table === "rpc:is_admin" ? { data: true } : { data: [] }) });
    expect(await readHulcViewer(fake.client, "u1")).toMatchObject({ canUseHulcFollowUp: true, isFfsaAdmin: true, grants: [] });
  });
});
