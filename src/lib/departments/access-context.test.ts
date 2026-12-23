import { describe, expect, it } from "vitest";
import { seedGrants } from "@/lib/services/seed";
import { resolveViewerAccess, type AccessInput } from "./access-context";

const ids = { media: "m-media", hulk: "m-hulk", leadership_team: "m-lead", prayer_and_worship: "m-pw", operations: "m-ops" };
const departments = [
  { id: ids.media, slug: "media", name: "Media" },
  { id: ids.hulk, slug: "hulk", name: "HULC" },
  { id: ids.leadership_team, slug: "leadership_team", name: "Leadership Team" },
  { id: ids.prayer_and_worship, slug: "prayer_and_worship", name: "Prayer & Worship" },
  { id: ids.operations, slug: "operations", name: "Operations" },
];
const services = [
  { service_key: "brand_kit", label: "Brand kit" },
  { service_key: "communications", label: "Communications" },
  { service_key: "spaces", label: "Spaces" },
  { service_key: "vehicles", label: "Vehicles" },
  { service_key: "prayer_room", label: "Prayer room" },
  { service_key: "contacts", label: "Contacts" },
];

function input(over: Partial<AccessInput> = {}): AccessInput {
  return {
    profile: { department: "media", job_title: "Designer", job_description: "Designs for the base" },
    memberships: [{ staff_ministry_id: ids.media, member_role: "member", is_point_leader: false }],
    roles: [],
    roleAssignments: [],
    directPermissions: [],
    roleBundles: [],
    departments,
    services,
    grants: seedGrants(ids),
    ...over,
  };
}

const svc = (ctx: ReturnType<typeof resolveViewerAccess>, key: string) => ctx.services.find((s) => s.serviceKey === key);
const union = (a: string[], b: string[]) => [...new Set([...a, ...b])].sort();

describe("viewer access context", () => {
  it("builds the baseline from the profile department and job metadata", () => {
    const ctx = resolveViewerAccess(input());
    expect(ctx.profile).toEqual({ departmentSlug: "media", jobTitle: "Designer", jobDescription: "Designs for the base", roles: [] });
    expect(ctx.homeDepartments).toEqual([
      { slug: "media", name: "Media", capacity: "member", isPointLeader: false, isProfileDepartment: true },
    ]);
    expect(ctx.baseline.departmentSlugs).toEqual(["media"]);
    expect(ctx.baseline.serviceKeys).toEqual(expect.arrayContaining(["brand_kit", "communications", "spaces", "prayer_room"]));
    expect(svc(ctx, "brand_kit")).toMatchObject({ capabilities: ["use", "manage", "own"], sources: ["home_department"], ownerDepartments: ["media"] });
    expect(svc(ctx, "spaces")?.sources).toContain("open_to_all");
    expect(ctx.unownedServices).toEqual([]);
  });

  it("treats leadership memberships as home departments", () => {
    const ctx = resolveViewerAccess(
      input({
        memberships: [
          { staff_ministry_id: ids.media, member_role: "member", is_point_leader: false },
          { staff_ministry_id: ids.operations, member_role: "leader", is_point_leader: false },
        ],
      })
    );
    expect(ctx.homeDepartments.map((d) => d.slug)).toEqual(["media", "operations"]);
    expect(svc(ctx, "vehicles")?.sources).toContain("home_department");
  });

  it("layers secondary department memberships on top of the baseline", () => {
    const ctx = resolveViewerAccess(
      input({
        profile: { department: "hulk", job_title: null, job_description: null },
        memberships: [
          { staff_ministry_id: ids.hulk, member_role: "member", is_point_leader: false },
          { staff_ministry_id: ids.media, member_role: "member", is_point_leader: false },
        ],
      })
    );
    expect(ctx.secondaryDepartments.map((d) => d.slug)).toEqual(["media"]);
    expect(ctx.baseline.serviceKeys).not.toContain("brand_kit");
    expect(ctx.extras.serviceKeys).toContain("brand_kit");
    expect(ctx.extras.departmentSlugs).toEqual(["media"]);
    expect(svc(ctx, "brand_kit")?.sources).toEqual(["secondary_department"]);
    expect(ctx.effective.departmentSlugs).toEqual(["hulk", "media"]);
  });

  it("layers explicit permissions and role bundles", () => {
    const ctx = resolveViewerAccess(
      input({
        profile: { department: "operations", job_title: null, job_description: null },
        memberships: [{ staff_ministry_id: ids.operations, member_role: "member", is_point_leader: false }],
        roles: [{ scope_type: null, roles: { name: "staff" } }],
        roleAssignments: [{ role_id: "role-1", scope_type: null }],
        directPermissions: [{ scope_type: null, permissions: { key: "brand_kit.view", module: "brand-kit" } }],
        roleBundles: [{ role_id: "role-1", permissions: { key: "communications.send", module: "communications" } }],
      })
    );
    expect(ctx.profile.roles).toEqual(["staff"]);
    expect(ctx.extras.directPermissionKeys).toEqual(["brand_kit.view"]);
    expect(ctx.extras.rolePermissionKeys).toEqual(["communications.send"]);
    expect(ctx.effective.permissionKeys).toEqual(["brand_kit.view", "communications.send"]);
    expect(svc(ctx, "brand_kit")?.sources).toContain("permission");
    expect(ctx.baseline.serviceKeys).not.toContain("brand_kit");
  });

  it("keeps staff_ministry-scoped grants scoped to that department, never org-wide", () => {
    const ctx = resolveViewerAccess(
      input({
        profile: { department: "operations", job_title: null, job_description: null },
        memberships: [{ staff_ministry_id: ids.operations, member_role: "member", is_point_leader: false }],
        directPermissions: [
          { scope_type: "staff_ministry", scope_id: ids.media, permissions: { key: "brand_kit.view", module: "brand-kit" } },
          { scope_type: "program", scope_id: "prog-1", permissions: { key: "schools.view", module: "schools" } },
        ],
      })
    );
    expect(ctx.effective.permissionKeys).toEqual([]);
    expect(ctx.extras.directPermissionKeys).toEqual([]);
    expect(ctx.extras.departmentScopedPermissions).toEqual([
      { key: "brand_kit.view", departmentId: ids.media, departmentSlug: "media" },
    ]);
    expect(ctx.extras.programScopedPermissions).toEqual([{ key: "schools.view", programId: "prog-1" }]);
    expect(svc(ctx, "brand_kit")).toBeUndefined();
  });

  it("ignores team and event scoped grants", () => {
    const ctx = resolveViewerAccess(
      input({ directPermissions: [{ scope_type: "team", scope_id: "x", permissions: { key: "brand_kit.view", module: "brand-kit" } }] })
    );
    expect(ctx.effective.permissionKeys).toEqual([]);
  });

  it("gives admins manage on catalogued services as an extra layer", () => {
    const ctx = resolveViewerAccess(
      input({
        profile: { department: null, job_title: null, job_description: null },
        memberships: [],
        roles: [{ scope_type: null, roles: { name: "admin" } }],
      })
    );
    expect(ctx.homeDepartments).toEqual([]);
    expect(svc(ctx, "brand_kit")?.sources).toContain("admin");
    expect(svc(ctx, "brand_kit")?.capabilities).toContain("manage");
  });

  it("effective is the union of baseline and extras", () => {
    const ctx = resolveViewerAccess(
      input({
        memberships: [
          { staff_ministry_id: ids.media, member_role: "member", is_point_leader: false },
          { staff_ministry_id: ids.operations, member_role: "member", is_point_leader: true },
        ],
        directPermissions: [{ scope_type: null, permissions: { key: "events.view", module: "events" } }],
      })
    );
    expect(ctx.effective.serviceKeys).toEqual(union(ctx.baseline.serviceKeys, ctx.extras.serviceKeys));
    expect(ctx.effective.departmentSlugs).toEqual(union(ctx.baseline.departmentSlugs, ctx.extras.departmentSlugs));
    expect(ctx.effective.permissionKeys).toEqual(ctx.extras.permissionKeys);
  });
});
