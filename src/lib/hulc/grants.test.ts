import { describe, expect, it } from "vitest";
import type { HulcRoleGrant } from "./contract";
import { allowedScopes, canManageGrant, hostExpiresAt, laterExpiry, type GrantTarget } from "./grants";

const R1 = "region-1";
const R2 = "region-2";
const C1 = "campus-1";
const C2 = "campus-2";

const g = (role: HulcRoleGrant["role"], scopeType: HulcRoleGrant["scopeType"], scopeId: string | null): HulcRoleGrant => ({ role, scopeType, scopeId, expiresAt: null });
const viewer = (grants: HulcRoleGrant[], isFfsaAdmin = false) => ({ isFfsaAdmin, grants });
const at = (role: GrantTarget["role"], campusId = C1, regionId = R1): GrantTarget => ({ role, scopeType: "campus", regionId, campusId });

describe("canManageGrant", () => {
  it("scopes follow Data: national admin is national, captain region or campus, the rest campus", () => {
    expect(allowedScopes("national_admin")).toEqual(["national"]);
    expect(allowedScopes("captain")).toEqual(["region", "campus"]);
    expect(allowedScopes("host")).toEqual(["campus"]);
    expect(canManageGrant(viewer([], true), { role: "host", scopeType: "region", regionId: R1, campusId: null })).toBe(false);
  });

  it("FFSA admins and national admins may grant anything valid", () => {
    for (const v of [viewer([], true), viewer([g("national_admin", "national", null)])]) {
      expect(canManageGrant(v, { role: "national_admin", scopeType: "national", regionId: null, campusId: null })).toBe(true);
      expect(canManageGrant(v, { role: "captain", scopeType: "region", regionId: R2, campusId: null })).toBe(true);
      expect(canManageGrant(v, at("core_team", C2, R2))).toBe(true);
    }
  });

  it("a region captain: campus captains and the four campus roles in their region only", () => {
    const v = viewer([g("captain", "region", R1)]);
    expect(canManageGrant(v, at("captain"))).toBe(true);
    for (const role of ["core_team", "host", "follow_up_helper", "member"] as const) expect(canManageGrant(v, at(role))).toBe(true);
    expect(canManageGrant(v, at("core_team", C2, R2))).toBe(false);
    expect(canManageGrant(v, { role: "captain", scopeType: "region", regionId: R1, campusId: null })).toBe(false);
    expect(canManageGrant(v, { role: "national_admin", scopeType: "national", regionId: null, campusId: null })).toBe(false);
  });

  it("a campus captain: the four campus roles at their campus, never another captain", () => {
    const v = viewer([g("captain", "campus", C1)]);
    expect(canManageGrant(v, at("host"))).toBe(true);
    expect(canManageGrant(v, at("captain"))).toBe(false);
    expect(canManageGrant(v, at("host", C2))).toBe(false);
  });

  it("core team, hosts, helpers and members grant nothing", () => {
    for (const role of ["core_team", "host", "follow_up_helper", "member"] as const) {
      expect(canManageGrant(viewer([g(role, "campus", C1)]), at("member"))).toBe(false);
    }
  });
});

describe("host expiry", () => {
  it("is the night's start plus 7 days; a bad date is null", () => {
    expect(hostExpiresAt("2026-12-02T17:00:00Z")).toBe("2026-12-09T17:00:00.000Z");
    expect(hostExpiresAt("not a date")).toBeNull();
  });

  it("keeps the later expiry, and no expiry beats any date", () => {
    expect(laterExpiry("2026-12-09T17:00:00Z", "2026-12-16T17:00:00Z")).toBe("2026-12-16T17:00:00Z");
    expect(laterExpiry("2026-12-16T17:00:00Z", "2026-12-09T17:00:00Z")).toBe("2026-12-16T17:00:00Z");
    expect(laterExpiry(null, "2026-12-09T17:00:00Z")).toBeNull();
  });
});
