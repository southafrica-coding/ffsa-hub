import { describe, expect, it } from "vitest";
import { SERVICE_CATALOG, SERVICE_OWNER_SEED, seedGrants } from "@/lib/services/seed";
import { serviceOwnership, unownedServiceKeys } from "./service-ownership";

const ids = {
  media: "m-media",
  hulk: "m-hulk",
  leadership_team: "m-lead",
  prayer_and_worship: "m-pw",
  operations: "m-ops",
};
const ministries = Object.entries(ids).map(([slug, id]) => ({ id, slug }));

describe("every Hub service is owned by a department", () => {
  it("gives every catalogued service at least one owning or managing department in the seed", () => {
    const grants = seedGrants(ids);
    expect(SERVICE_CATALOG.length).toBeGreaterThan(0);
    expect(unownedServiceKeys(SERVICE_CATALOG, grants, ministries)).toEqual([]);
    for (const row of serviceOwnership(SERVICE_CATALOG, grants, ministries)) {
      expect(row.ownerDepartments.length, row.serviceKey).toBeGreaterThan(0);
      for (const slug of row.ownerDepartments) expect(Object.keys(ids)).toContain(slug);
    }
  });

  it("seeds an own or manage row for every catalogue entry", () => {
    for (const service of SERVICE_CATALOG) {
      const owned = SERVICE_OWNER_SEED.some(
        (row) => row.service_key === service.service_key && row.ministry_slug && (row.capability === "own" || row.capability === "manage")
      );
      expect(owned, service.service_key).toBe(true);
    }
  });

  it("flags a service that only has manage rows, matching migration 539", () => {
    const grants = [{ service_key: "managed", staff_ministry_id: "m-media", capability: "manage" as const }];
    expect(unownedServiceKeys([{ service_key: "managed" }], grants, ministries)).toEqual(["managed"]);
    expect(serviceOwnership([{ service_key: "managed" }], grants, ministries)[0].ownerDepartments).toEqual(["media"]);
  });

  it("flags a service that only has use rows", () => {
    const grants = [
      { service_key: "orphan", staff_ministry_id: null, capability: "use" as const },
      { service_key: "orphan", staff_ministry_id: "m-media", capability: "use" as const },
    ];
    expect(unownedServiceKeys([{ service_key: "orphan" }], grants, ministries)).toEqual(["orphan"]);
  });
});
