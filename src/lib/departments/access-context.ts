// Pure resolver for the viewer access context.
//
//   effectiveAccess = homeDepartmentBaseline ∪ extras
//
// homeDepartmentBaseline: what the person's home department(s) give them
// through service_owners rows (their membership role in that department),
// plus services open to everyone signed in.
// extras: services from secondary department memberships and point-leader
// rows, admin rights, and explicit permission grants (direct or via a role
// bundle) whose module maps to a service.
// The resolver describes access; it does not grant it.

import { grantCounts, namesOf, permissionOf } from "@/lib/auth/grant-scope";
import { memberMatchesGrant, isOpenToAll } from "@/lib/services/access";
import type { ServiceOwnerRow } from "@/lib/services/seed";
import type { ActiveMembership, RoleGrant } from "./internal/repository";
import type {
  AccessLayer,
  DepartmentScopedPermission,
  ProgramScopedPermission,
  CapabilitySource,
  ResolvedServiceCapability,
  ServiceCapabilityName,
  ViewerAccessContext,
  ViewerHomeDepartment,
} from "./access-context-contract";
import { serviceOwnership, unownedServiceKeys } from "./service-ownership";

const ADMIN_ROLES = ["super_admin", "admin"];

/** Hub permission module -> services catalogue key. */
export const MODULE_SERVICES: Record<string, string[]> = {
  bookings: ["spaces", "vehicles", "gear_hire"],
  equipment: ["gear_hire"],
  communications: ["communications"],
  contacts: ["contacts"],
  evangelism: ["evangelism"],
  "prayer-room": ["prayer_room"],
  prayer_room: ["prayer_room"],
  "brand-kit": ["brand_kit"],
  brand_kit: ["brand_kit"],
  "song-library": ["song_library"],
  song_library: ["song_library"],
};

type Perm = { key?: string; module?: string } | { key?: string; module?: string }[] | null;

export interface PermissionGrantRow {
  scope_type?: string | null;
  scope_id?: string | null;
  permissions?: Perm;
}

export interface RoleBundleRow {
  role_id?: string;
  permissions?: Perm;
}

export interface RoleAssignmentRow {
  role_id?: string;
  scope_type?: string | null;
  scope_id?: string | null;
}

export interface AccessInput {
  profile: { department: string | null; job_title: string | null; job_description: string | null };
  memberships: readonly ActiveMembership[];
  roles: readonly RoleGrant[];
  roleAssignments: readonly RoleAssignmentRow[];
  directPermissions: readonly PermissionGrantRow[];
  roleBundles: readonly RoleBundleRow[];
  departments: readonly { id: string; slug: string; name: string }[];
  services: readonly { service_key: string; label: string }[];
  grants: readonly ServiceOwnerRow[];
}

function dedupeScoped<T extends { key: string }>(list: T[], id: (x: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const x of list) {
    if (seen.has(id(x))) continue;
    seen.add(id(x));
    out.push(x);
  }
  return out.sort((a, b) => id(a).localeCompare(id(b)));
}

function sorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort();
}

function permOf(row: { permissions?: Perm }): { key?: string; module?: string } | null {
  return permissionOf({ permissions: row.permissions });
}


export function resolveViewerAccess(input: AccessInput): ViewerAccessContext {
  const byId = new Map(input.departments.map((d) => [d.id, d]));
  const bySlug = new Map(input.departments.map((d) => [d.slug, d]));
  const membershipOf = new Map(input.memberships.map((m) => [m.staff_ministry_id, m]));

  const roleNames = sorted(
    input.roles.flatMap((row) => (grantCounts(row.scope_type, row.scope_id, undefined) ? namesOf(row.roles) : []))
  );
  const isAdmin = roleNames.some((name) => ADMIN_ROLES.includes(name));

  const profileSlug = input.profile.department?.trim() || null;
  const homeIds = new Set<string>();
  const profileDept = profileSlug ? bySlug.get(profileSlug) : undefined;
  if (profileDept) homeIds.add(profileDept.id);
  for (const m of input.memberships) {
    if (m.member_role === "leader" && byId.has(m.staff_ministry_id)) homeIds.add(m.staff_ministry_id);
  }

  const describe = (id: string): ViewerHomeDepartment => {
    const d = byId.get(id)!;
    const m = membershipOf.get(id);
    return {
      slug: d.slug,
      name: d.name,
      capacity: m ? (m.member_role === "leader" ? "leader" : "member") : "none",
      isPointLeader: m?.is_point_leader === true,
      isProfileDepartment: d.slug === profileSlug,
    };
  };
  const homeDepartments = [...homeIds]
    .map(describe)
    .sort((a, b) => Number(b.isProfileDepartment) - Number(a.isProfileDepartment) || a.name.localeCompare(b.name));
  const secondaryDepartments = input.memberships
    .filter((m) => !homeIds.has(m.staff_ministry_id) && byId.has(m.staff_ministry_id))
    .map((m) => describe(m.staff_ministry_id))
    .sort((a, b) => a.name.localeCompare(b.name));

  const homeMemberships = input.memberships.filter((m) => homeIds.has(m.staff_ministry_id));
  const secondaryMemberships = input.memberships.filter((m) => !homeIds.has(m.staff_ministry_id));
  const isPointLeader = input.memberships.some((m) => m.is_point_leader);

  const direct = new Set<string>();
  const bundled = new Set<string>();
  const departmentScoped: DepartmentScopedPermission[] = [];
  const programScoped: ProgramScopedPermission[] = [];
  const permissionServices = new Set<string>();
  const noteService = (p: { key?: string; module?: string } | null) => {
    if (!p?.key) return;
    const moduleName = p.module ?? p.key.split(".")[0];
    for (const key of MODULE_SERVICES[moduleName] ?? []) permissionServices.add(key);
  };
  for (const row of input.directPermissions) {
    const p = permOf(row);
    if (!p?.key) continue;
    const scopeType = row.scope_type ?? null;
    if (scopeType === null) {
      // Unscoped: org-wide.
      direct.add(p.key);
      noteService(p);
    } else if (scopeType === "staff_ministry") {
      // Department-scoped. Prod has_permission() currently ignores scope_type
      // for most keys, so this is resolved here in TypeScript and is never
      // treated as org-wide. It does not add the service to extras.serviceKeys.
      const id = typeof row.scope_id === "string" ? row.scope_id : null;
      if (!id) continue;
      departmentScoped.push({ key: p.key, departmentId: id, departmentSlug: byId.get(id)?.slug ?? null });
    } else if (scopeType === "program") {
      // Program-scoped: applies inside that program only.
      programScoped.push({ key: p.key, programId: typeof row.scope_id === "string" ? row.scope_id : null });
    }
    // team / event scopes are not part of this context.
  }
  // Only unscoped role assignments lend their bundle org-wide.
  const assignedRoles = new Set(
    input.roleAssignments.flatMap((a) => (typeof a.role_id === "string" && a.scope_type == null ? [a.role_id] : []))
  );
  for (const row of input.roleBundles) {
    if (typeof row.role_id !== "string" || !assignedRoles.has(row.role_id)) continue;
    const p = permOf(row);
    if (!p?.key) continue;
    bundled.add(p.key);
    noteService(p);
  }

  const ownership = new Map(serviceOwnership(input.services, input.grants, input.departments).map((o) => [o.serviceKey, o]));
  const labels = new Map(input.services.map((s) => [s.service_key, s.label]));
  const keys = sorted([...input.services.map((s) => s.service_key), ...input.grants.map((g) => g.service_key)]);

  const baselineServices = new Set<string>();
  const extraServices = new Set<string>();
  const services: ResolvedServiceCapability[] = [];
  const order: ServiceCapabilityName[] = ["use", "manage", "own", "moderate"];

  for (const serviceKey of keys) {
    const grants = input.grants.filter((g) => g.service_key === serviceKey);
    const caps = new Set<ServiceCapabilityName>();
    const base = new Set<CapabilitySource>();
    const extra = new Set<CapabilitySource>();

    if (grants.some((g) => isOpenToAll(g))) {
      caps.add("use");
      base.add("open_to_all");
    }
    for (const wanted of ["use", "manage", "moderate"] as const) {
      if (grants.some((g) => !g.any_point_leader && memberMatchesGrant(g, homeMemberships, wanted))) {
        caps.add(wanted);
        base.add("home_department");
      }
      if (grants.some((g) => !g.any_point_leader && memberMatchesGrant(g, secondaryMemberships, wanted))) {
        caps.add(wanted);
        extra.add("secondary_department");
      }
    }
    if (isPointLeader && grants.some((g) => g.any_point_leader && g.capability === "use")) {
      caps.add("use");
      extra.add("point_leader");
    }
    const own = ownership.get(serviceKey);
    const ownsThroughHome = own?.ownerDepartments.some((slug) => {
      const d = bySlug.get(slug);
      return !!d && homeIds.has(d.id) && membershipOf.has(d.id);
    });
    if (ownsThroughHome) caps.add("own");
    if (isAdmin && grants.length > 0) {
      caps.add("use");
      caps.add("manage");
      extra.add("admin");
    }
    if (permissionServices.has(serviceKey)) {
      caps.add("use");
      extra.add("permission");
    }
    if (base.size > 0) baselineServices.add(serviceKey);
    if (extra.size > 0) extraServices.add(serviceKey);
    if (caps.size === 0) continue;
    services.push({
      serviceKey,
      name: labels.get(serviceKey) ?? serviceKey,
      ownerDepartments: own?.ownerDepartments ?? [],
      capabilities: order.filter((c) => caps.has(c)),
      sources: [...base, ...extra].sort(),
    });
  }

  const permissionKeys = sorted([...direct, ...bundled]);
  const baseline: AccessLayer = {
    departmentSlugs: sorted(homeDepartments.map((d) => d.slug)),
    serviceKeys: sorted(baselineServices),
    permissionKeys: [],
  };
  const extras = {
    departmentSlugs: sorted(secondaryDepartments.map((d) => d.slug)),
    serviceKeys: sorted(extraServices),
    permissionKeys,
    directPermissionKeys: sorted(direct),
    rolePermissionKeys: sorted(bundled),
    /** user_permissions rows with scope_type 'staff_ministry': apply only in that department. */
    departmentScopedPermissions: dedupeScoped(departmentScoped, (x) => `${x.key}|${x.departmentId}`),
    /** user_permissions rows with scope_type 'program': apply only in that program. */
    programScopedPermissions: dedupeScoped(programScoped, (x) => `${x.key}|${x.programId}`),
  };
  return {
    profile: {
      departmentSlug: profileSlug,
      jobTitle: input.profile.job_title?.trim() || null,
      jobDescription: input.profile.job_description?.trim() || null,
      roles: roleNames,
    },
    homeDepartments,
    secondaryDepartments,
    baseline,
    extras,
    effective: {
      departmentSlugs: sorted([...baseline.departmentSlugs, ...extras.departmentSlugs]),
      serviceKeys: sorted([...baseline.serviceKeys, ...extras.serviceKeys]),
      permissionKeys,
    },
    services,
    unownedServices: unownedServiceKeys(input.services, input.grants, input.departments),
  };
}
