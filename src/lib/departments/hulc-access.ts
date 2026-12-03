// The one HULC hook into department access (plan section 3.3).
//
// canUseHulcFollowUp is true only on the HULC home (slug "hulk"), only while
// HULC_FOLLOW_UP_ENABLED is exactly "true", and only for an FFSA admin /
// super_admin or someone with a live HULC role. It never widens People,
// Budget, OKRs, Rocks, L10 or any department API: those still ask for
// canSeeDepartmentDetail / canSeeBudget.
//
// Fail closed: a missing or failing RPC answers false and never fails the
// department page for anyone else.

import { HULC_DEPARTMENT_SLUG } from "@/lib/hulc/contract";
import { hulcFollowUpEnabled } from "@/lib/hulc/flags";
import { callerHasLiveHulcRole } from "@/lib/hulc/viewer";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export function isHulcHome(slug: string | null | undefined): boolean {
  return slug === HULC_DEPARTMENT_SLUG;
}

async function callerIsAdmin(user: Client): Promise<boolean> {
  try {
    const { data, error } = await user.rpc("is_admin");
    return !error && data === true;
  } catch {
    return false;
  }
}

/** For the caller's own session client. No RPC at all unless this is the HULC home and the flag is on. */
export async function viewerCanUseHulcFollowUp(user: Client, slug: string | null | undefined): Promise<boolean> {
  if (!isHulcHome(slug) || !hulcFollowUpEnabled()) return false;
  const [admin, role] = await Promise.all([callerIsAdmin(user), callerHasLiveHulcRole(user)]);
  return admin || role;
}

/** Field-only: may use Follow-up, sees no department detail and no budget (core team, host, helper). */
export function isHulcFieldOnly(access: {
  canUseHulcFollowUp?: boolean;
  canSeeDepartmentDetail: boolean;
  canSeeBudget: boolean;
}): boolean {
  return access.canUseHulcFollowUp === true && !access.canSeeDepartmentDetail && !access.canSeeBudget;
}
