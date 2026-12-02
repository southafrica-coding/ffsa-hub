import "server-only";

import { notFound } from "next/navigation";
import { sessionClient } from "@/lib/departments/load";
import { requireSignedIn } from "@/lib/departments/session";
import { HULC_DEPARTMENT_SLUG, type HulcViewer } from "@/lib/hulc/contract";
import { hulcFollowUpEnabled } from "@/lib/hulc/flags";
import { readHulcViewer } from "@/lib/hulc/viewer";

/**
 * The follow-up pages' gate, the same as the API's: slug "hulk" and HULC_FOLLOW_UP_ENABLED
 * "true" (else 404), signed in and active (else login / 404), then canUseHulcFollowUp (else
 * 404, like any department a viewer can't open). Uses the department page's session helpers.
 */
export async function requireHulcFollowUp(slug: string, returnPath: string): Promise<HulcViewer> {
  if (slug !== HULC_DEPARTMENT_SLUG || !hulcFollowUpEnabled()) notFound();
  const user = await requireSignedIn(returnPath);
  const supabase = await sessionClient();
  const viewer = await readHulcViewer(supabase, user.id);
  if (!viewer.canUseHulcFollowUp) notFound();
  return viewer;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}
