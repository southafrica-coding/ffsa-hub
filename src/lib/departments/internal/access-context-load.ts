import "server-only";

// Loads the viewer access context. Best effort: any failed read leaves
// that part empty and the payload still returns, so a metadata read can
// never break the home, the department list or the services list.

import { getAuthedUser } from "@/lib/api-auth";
import { listActiveMemberships, listDepartmentRows, listUserRoleGrants } from "./repository";
import { listServiceOwnerRows, listServices } from "@/lib/services/internal/repository";
import {
  resolveViewerAccess,
  type PermissionGrantRow,
  type RoleAssignmentRow,
  type RoleBundleRow,
} from "../access-context";
import type { ViewerAccessContext } from "../access-context-contract";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

async function safe<T>(run: () => PromiseLike<{ data: T | null; error: unknown }>, fallback: T): Promise<T> {
  try {
    const { data, error } = await run();
    if (error || data == null) return fallback;
    return data;
  } catch {
    return fallback;
  }
}

export async function loadViewerAccessContext(userClient: Client): Promise<ViewerAccessContext | null> {
  try {
    const userId = (await getAuthedUser(userClient))?.id;
    if (!userId) return null;
    const [profile, memberships, roles, assignments, direct, departments, services, grants] = await Promise.all([
      safe<{ department: string | null; job_title: string | null; job_description: string | null } | null>(
        () => userClient.from("users").select("department, job_title, job_description").eq("id", userId).maybeSingle(),
        null
      ),
      listActiveMemberships(userClient, userId),
      listUserRoleGrants(userClient, userId),
      safe<RoleAssignmentRow[]>(
        () => userClient.from("user_roles").select("role_id, scope_type, scope_id").eq("user_id", userId),
        []
      ),
      safe<PermissionGrantRow[]>(
        () =>
          userClient
            .from("user_permissions")
            .select("scope_type, scope_id, permissions!inner(key, module)")
            .eq("user_id", userId),
        []
      ),
      listDepartmentRows(userClient),
      listServices(userClient),
      listServiceOwnerRows(userClient),
    ]);
    const roleIds = [...new Set(assignments.flatMap((a) => (typeof a.role_id === "string" ? [a.role_id] : [])))];
    const bundles =
      roleIds.length === 0
        ? []
        : await safe<RoleBundleRow[]>(
            () => userClient.from("role_permissions").select("role_id, permissions!inner(key, module)").in("role_id", roleIds),
            []
          );
    return resolveViewerAccess({
      profile: profile ?? { department: null, job_title: null, job_description: null },
      memberships: memberships.error ? [] : memberships.data,
      roles: roles.error ? [] : roles.data,
      roleAssignments: assignments,
      directPermissions: direct,
      roleBundles: bundles,
      departments: departments.error ? [] : departments.data,
      services: services.error ? [] : services.data,
      grants: grants.error ? [] : grants.data,
    });
  } catch (error) {
    console.error("[departments] viewer access context failed", error);
    return null;
  }
}

export function wantsViewerContext(request: Request | undefined): boolean {
  if (!request) return false;
  try {
    const include = new URL(request.url).searchParams.get("include") ?? "";
    return include
      .split(",")
      .map((s) => s.trim())
      .includes("viewerContext");
  } catch {
    return false;
  }
}
