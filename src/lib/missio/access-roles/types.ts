// Contract for the admin Missio-roles API (Hub Backend owns the route):
//   GET    /api/admin/users/[userId]/missio-roles          -> 200 MissioRolesList
//   POST   /api/admin/users/[userId]/missio-roles {role}   -> 201 MissioRoleGrant
//   DELETE /api/admin/users/[userId]/missio-roles/[role]   -> 204
// Errors are `{ error: code }` only. The UI maps each code to its own copy and
// never shows server text.

/** Every org_staff_roles.role value (migration 338). */
export const MISSIO_ROLES = ["pastor", "admin", "finance", "coach", "house_church_leader", "team_leader"] as const;
export type MissioRole = (typeof MISSIO_ROLES)[number];

/** Roles an FFSA admin can add or remove here. admin and finance are read-only (POST/DELETE say role_not_editable). */
export const EDITABLE_MISSIO_ROLES = ["pastor", "coach", "house_church_leader", "team_leader"] as const;
export type EditableMissioRole = (typeof EDITABLE_MISSIO_ROLES)[number];

export function isMissioRole(value: unknown): value is MissioRole {
  return typeof value === "string" && (MISSIO_ROLES as readonly string[]).includes(value);
}

export function isEditableMissioRole(value: unknown): value is EditableMissioRole {
  return typeof value === "string" && (EDITABLE_MISSIO_ROLES as readonly string[]).includes(value);
}

export type MissioRoleGrant = { role: MissioRole; grantedAt: string | null };

export type MissioRolesList = {
  roles: MissioRoleGrant[];
  /** The person holds an FFSA staff role on user_roles. */
  hasFfsaStaffRole: boolean;
};

/** Codes the route sends, plus `unavailable` (route not deployed yet) from the client. */
export const MISSIO_ROLES_ERROR_CODES = [
  "unauthenticated",
  "forbidden",
  "self_edit",
  "invalid_role",
  "role_not_editable",
  "user_not_found",
  "already_granted",
  "not_granted",
  "server_error",
  "unavailable",
] as const;
export type MissioRolesErrorCode = (typeof MISSIO_ROLES_ERROR_CODES)[number];
