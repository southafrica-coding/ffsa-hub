import "server-only";
import { cache } from "react";
import { MISSIO_PEOPLE_ROLES, MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";
import { sundayFeedbackSummaryActive } from "@/lib/missio/sunday-feedback/flags";

/**
 * Who sees Team feedback (the tab, the panel and Remind): the read side is on
 * (WhatsApp feedback or the open link, Backend's sundayFeedbackSummaryActive)
 * and the caller passes the Volunteers gate (Missio pastor). Pastor-only by
 * Jack's decision, even though the routes also accept org admins.
 * Cached per request so a tab host and the panel can both ask.
 */
export const canSeeTeamFeedback = cache(async (): Promise<boolean> => {
  if (!sundayFeedbackSummaryActive()) return false;
  const access = await requireOrgRole(MISSIO_SLUG, MISSIO_PEOPLE_ROLES);
  return !("response" in access);
});
