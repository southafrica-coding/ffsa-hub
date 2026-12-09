import { redirect } from "next/navigation";
import { MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";
import { MISSIO_SUNDAYS_ACCESS_ROLES, isSundaysOnlyViewer } from "./access";
import type { MissioMe } from "./types-shim";

/** Build a viewer from the roles requireOrgRole already loaded. */
export function missioMeFromHeldRoles(roles: readonly string[]): MissioMe {
  return {
    orgs: [{ id: "org-missio", slug: "missio", name: "Missio Church" }],
    rolesByOrg: { missio: [...roles] as MissioMe["rolesByOrg"][string] },
    currentOrg: "missio",
  };
}

/**
 * Send a Sundays-only team leader to /missio/sundays. Intended for /missio
 * section layouts outside Home and Sundays. Leaves 401/403 to the page when
 * the viewer is not a Sundays-only team leader. Does not widen canAccessMissio.
 */
export async function redirectSundaysOnlyFromMissio(): Promise<void> {
  const access = await requireOrgRole(MISSIO_SLUG, MISSIO_SUNDAYS_ACCESS_ROLES);
  if ("response" in access) return;
  if (isSundaysOnlyViewer(missioMeFromHeldRoles(access.roles))) {
    redirect("/missio/sundays");
  }
}
