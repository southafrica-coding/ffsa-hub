import "server-only";

import { notFound } from "next/navigation";
import { sessionClient } from "@/lib/departments/load";
import { requireSignedIn } from "@/lib/departments/session";
import { HULC_DEPARTMENT_SLUG, type HulcViewer } from "@/lib/hulc/contract";
import { hulcFollowUpEnabled } from "@/lib/hulc/flags";
import { hulcSkipsStaffProfileGate } from "@/lib/hulc/profile-gate";
import { readHulcViewer } from "@/lib/hulc/viewer";

/**
 * The follow-up pages' gate, the same as the API's: slug "hulk" and HULC_FOLLOW_UP_ENABLED
 * "true" (else 404), signed in and active (else login / 404), then canUseHulcFollowUp (else
 * 404, like any department a viewer can't open). Uses the department page's session helpers.
 */
export async function requireHulcFollowUp(slug: string, returnPath: string): Promise<HulcViewer> {
  const { viewer } = await requireHulcFollowUpSession(slug, returnPath);
  if (!viewer.canUseHulcFollowUp) notFound();
  return viewer;
}

/**
 * The same gate, but a signed-in viewer WITHOUT HULC access is returned (not 404'd), so the page
 * can render HulcSessionGuard with canUseHulcFollowUp false: that clears whatever HULC left on
 * the phone (role lost) and shows plain "no access" copy, never HULC data. Only the user id and
 * the viewer go to the page; the page passes booleans and the id to the client.
 */
export async function requireHulcFollowUpSession(
  slug: string,
  returnPath: string
): Promise<{ viewer: HulcViewer; userId: string; agreementRequired: boolean }> {
  if (slug !== HULC_DEPARTMENT_SLUG || !hulcFollowUpEnabled()) notFound();
  const user = await requireSignedIn(returnPath);
  const supabase = await sessionClient();
  const viewer = await readHulcViewer(supabase, user.id);
  // The volunteer agreement (AgreementGate) is for HULC users who skip the staff profile gate:
  // everyone else signed the Hub's own agreements there. Only asked of HULC users.
  const agreementRequired = viewer.canUseHulcFollowUp ? await hulcSkipsStaffProfileGate(supabase, user.id) : false;
  return { viewer, userId: user.id, agreementRequired };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}
