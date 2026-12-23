import { describe, expect, it } from "vitest";
import type { HubService } from "@/lib/departments/ui-contract";
import { categorizeService, filterServices, owningDepartmentName, partitionServicesByAccess } from "./service-helpers";

function makeService(overrides: Partial<HubService>): HubService {
  return {
    id: "bookings",
    name: "Room Bookings",
    summary: "Reserve spaces across the base",
    href: "/bookings",
    moduleId: "bookings",
    owners: [{ slug: "operations", role: "owner" }],
    audience: "all_signed_in",
    ...overrides,
  };
}

describe("service-helpers", () => {
  it("puts services into clear categories", () => {
    expect(categorizeService(makeService({ id: "prayer_room", name: "Prayer Room", moduleId: "prayer" }))).toBe("prayer_worship");
    expect(categorizeService(makeService({ id: "fleet", name: "Vehicle Fleet", moduleId: "vehicles" }))).toBe("spaces_fleet");
    expect(categorizeService(makeService({ id: "visas", name: "Visas & Letters", moduleId: "visas" }))).toBe("people_leave");
    expect(
      categorizeService(makeService({ id: "comms", name: "Campaigns", summary: "Send newsletters", href: "/communications", moduleId: "communications" }))
    ).toBe("comms_outreach");
  });

  it("puts Evangelism Follow-up under Comms & Outreach, not People & Leave (S4)", () => {
    expect(
      categorizeService(
        makeService({
          id: "evangelism",
          name: "Evangelism Follow-up",
          summary: "Follow up with people who responded.",
          href: "/evangelism",
          moduleId: "evangelism",
        })
      )
    ).toBe("comms_outreach");
    expect(categorizeService(makeService({ id: "communications", name: "Communications", summary: "Newsletters", href: "/communications", moduleId: "communications" }))).toBe("comms_outreach");
  });

  it("always names an owning department, never a blank", () => {
    const names = new Map([["operations", "Base Operations"]]);
    expect(owningDepartmentName(makeService({}), names)).toBe("Base Operations");
    expect(owningDepartmentName(makeService({ owners: [{ slug: "donor_dev", role: "owner" }] }), names)).toBe("Donor Dev");
    expect(owningDepartmentName(makeService({ owners: [] }), names)).toBe("Base-wide service");
  });

  it("puts home-department services before shared and extra-access services", () => {
    const services = [
      makeService({ id: "fleet", owners: [{ slug: "operations", role: "owner" }] }),
      makeService({ id: "prayer", owners: [{ slug: "prayer_and_worship", role: "owner" }] }),
    ];
    const depts = [
      { slug: "prayer_and_worship", viewerMembership: "leader" as const },
      { slug: "operations", viewerMembership: "none" as const },
    ];
    const result = partitionServicesByAccess(services, depts);
    expect(result.homeDepartment.map((s) => s.id)).toEqual(["prayer"]);
    expect(result.sharedAndExtra.map((s) => s.id)).toEqual(["fleet"]);
  });

  it("filters by query, category, and owning department", () => {
    const names = new Map([
      ["operations", "Base Operations"],
      ["prayer_and_worship", "Prayer & Worship"],
    ]);
    const services = [
      makeService({ id: "fleet", name: "Vehicle Fleet", owners: [{ slug: "operations", role: "owner" }] }),
      makeService({ id: "prayer_room", name: "Prayer Room", moduleId: "prayer", owners: [{ slug: "prayer_and_worship", role: "owner" }] }),
    ];
    expect(
      filterServices(services, { query: "", category: "all", departmentSlug: "prayer_and_worship", departmentNames: names }).map((s) => s.id)
    ).toEqual(["prayer_room"]);
    expect(filterServices(services, { query: "vehicle", category: "spaces_fleet", departmentNames: names }).map((s) => s.id)).toEqual(["fleet"]);
    expect(filterServices(services, { query: "prayer & worship", category: "all", departmentNames: names }).map((s) => s.id)).toEqual([
      "prayer_room",
    ]);
  });
});
