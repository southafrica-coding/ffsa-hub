/**
 * Viewer access context (Wave 1 scope addition).
 *
 * Every Hub service is owned or managed by at least one department
 * (service_owners rows with capability own or manage).
 *
 * A signed-in person's default experience comes from their home
 * department(s) and job description, plus any extra access layered on top
 * of the existing Hub permission system:
 *
 *   effectiveAccess = homeDepartmentBaseline(home departments + role/job)
 *                     ∪ explicit extra permissions ∪ secondary department roles
 *
 * Permission scopes. permissionKeys lists only UNSCOPED grants (scope_type
 * null) plus bundles from unscoped role assignments. A user_permissions row
 * with scope_type 'staff_ministry' is listed under
 * extras.departmentScopedPermissions for that scope_id department only.
 * Caveat (prod, until Hub Data migration 539): has_permission() matches ANY
 * user_permissions row regardless of scope_type, except finance.% and
 * schools.templates.manage, so a staff_ministry-scoped row would act
 * org-wide in the database. This resolver never writes permission rows and
 * never calls has_permission() for department-scoped checks; it reads
 * scope_type/scope_id itself. Do not insert staff_ministry-scoped
 * user_permissions rows for non-finance keys until has_permission() is
 * narrowed.
 *
 * This is descriptive metadata for the UI and apps/mobile. It never grants
 * anything: every route still runs its own access checks.
 *
 * Where it appears (additive, existing fields unchanged):
 *   GET /api/departments/[slug]  DepartmentHome.viewerContext
 *   GET /api/departments         bare DepartmentSummary[]; with
 *                                ?include=viewerContext -> { departments, viewerContext }
 *   GET /api/services            bare HubService[]; with
 *                                ?include=viewerContext -> { services, viewerContext }
 */

import type { PersonCapacity } from "./ui-contract";

export type ServiceCapabilityName = "use" | "manage" | "own" | "moderate";

export type CapabilitySource =
  | "home_department"
  | "secondary_department"
  | "point_leader"
  | "open_to_all"
  | "admin"
  | "permission";

export interface ViewerHomeDepartment {
  slug: string;
  name: string;
  /** Membership capacity in that department, or none when it is only the profile department. */
  capacity: PersonCapacity | "none";
  isPointLeader: boolean;
  /** users.department names this slug. */
  isProfileDepartment: boolean;
}

export interface ViewerProfile {
  /** users.department: the staff_ministries.slug the person predominantly serves in. */
  departmentSlug: string | null;
  /** users.job_title. */
  jobTitle: string | null;
  /** users.job_description. */
  jobDescription: string | null;
  /** Unscoped Hub role names (user_roles with no scope). */
  roles: string[];
}

export interface ResolvedServiceCapability {
  serviceKey: string;
  name: string;
  /** Departments that own or manage the service. */
  ownerDepartments: string[];
  capabilities: ServiceCapabilityName[];
  sources: CapabilitySource[];
}

export interface DepartmentScopedPermission {
  key: string;
  /** staff_ministries.id from user_permissions.scope_id. */
  departmentId: string;
  departmentSlug: string | null;
}

export interface ProgramScopedPermission {
  key: string;
  programId: string | null;
}

export interface AccessLayer {
  departmentSlugs: string[];
  serviceKeys: string[];
  permissionKeys: string[];
}

export interface ViewerAccessContext {
  profile: ViewerProfile;
  /** Profile department plus departments the person leads. */
  homeDepartments: ViewerHomeDepartment[];
  /** Other active memberships. */
  secondaryDepartments: ViewerHomeDepartment[];
  baseline: AccessLayer;
  extras: AccessLayer & {
    /** Permission keys granted directly (user_permissions). */
    directPermissionKeys: string[];
    /** Permission keys that come from a role's bundle (role_permissions). */
    rolePermissionKeys: string[];
    /**
     * Direct grants with scope_type 'staff_ministry'. They apply only in
     * departmentId and are NOT in permissionKeys.
     */
    departmentScopedPermissions: DepartmentScopedPermission[];
    /** Direct grants with scope_type 'program'. Apply only in that program. */
    programScopedPermissions: ProgramScopedPermission[];
  };
  effective: AccessLayer;
  services: ResolvedServiceCapability[];
  /**
   * Catalogued services with no owning or managing department.
   * [] when the catalogue follows the rule; lets UI flag drift.
   */
  unownedServices: string[];
}
