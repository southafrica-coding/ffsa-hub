import "server-only";
import { cache } from "react";
import { MISSIO_PEOPLE_ROLES, MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";
import { formatServiceDate, lastSundayOnOrBefore } from "@/lib/missio/sunday-feedback/dates";
import { missioSundayFeedbackEnabled } from "@/lib/missio/sunday-feedback/flags";
import { loadTeamFeedbackHistory } from "./history";
import type { TeamFeedbackPageData } from "./types";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Who may see Team feedback: Sunday feedback is on and the Volunteers gate
 * (Missio pastor, the same check as /api/missio/volunteers) passes.
 * Cached per request so a tab host and the panel can both ask.
 */
const teamFeedbackAccess = cache(async () => {
  if (!missioSundayFeedbackEnabled()) return null;
  const access = await requireOrgRole(MISSIO_SLUG, MISSIO_PEOPLE_ROLES);
  return "response" in access ? null : access;
});

/** For a tab host: show the Team feedback tab at all? */
export async function canSeeTeamFeedback(): Promise<boolean> {
  return (await teamFeedbackAccess()) != null;
}

/**
 * Data for the Team feedback panel, or null to render nothing.
 * `serviceDate` defaults to the last Sunday on or before `now` (SAST).
 * History is every Sunday before it; this week comes from Backend's GET in the browser.
 */
export async function loadTeamFeedbackPageData({
  serviceDate,
  now = new Date(),
}: { serviceDate?: string; now?: Date } = {}): Promise<TeamFeedbackPageData | null> {
  const access = await teamFeedbackAccess();
  if (!access) return null;
  const date = serviceDate && ISO_DATE.test(serviceDate) ? serviceDate : lastSundayOnOrBefore(now);
  const history = await loadTeamFeedbackHistory(access.orgId, { db: access.supabase, before: date });
  return { serviceDate: date, serviceDateLabel: formatServiceDate(date), history };
}
