import "server-only";
import { pcoBasicAuth } from "@/lib/missio/serve-join/pco-client";
import type { PcoServicesDeps } from "@/lib/missio/serve-join/pco-services";
import { sundayFeedbackSummaryActive, type SundayFeedbackFlags } from "../flags";
import { lookupLeadContacts } from "./recipients";
import { feedbackSunday, isSundayDate, serviceDateLabel } from "./schedule";
import type { SundayFeedbackStore } from "./store";
import { buildSundayFeedbackSummary, type SundayFeedbackSummary } from "./summary";

export type SummaryLoadDeps = {
  store: SundayFeedbackStore;
  pco?: PcoServicesDeps;
  env?: Readonly<Record<string, string | undefined>>;
  now?: () => Date;
  flags?: SundayFeedbackFlags;
};

export type SummaryLoadResult =
  | { status: "off" }
  | { status: "invalid_date" }
  | { status: "no_org" }
  | { status: "ok"; summary: SundayFeedbackSummary };

/**
 * The pastors' summary for one Sunday (default: the Sunday the current week's
 * feedback is about). Only call after the caller is checked as an active
 * Missio pastor or org admin. On when the WhatsApp feedback is active or the
 * open link is on (sundayFeedbackSummaryActive); open-link entries ride along. Reads 472 through the service-role store
 * (FORCE RLS). Team names are invites.team_name (stored at send time, never
 * the 460 team map); lead names are read live from Planning Center People.
 * If PCO can't be read the summary still loads, with lead names null and
 * namesPartial true.
 */
export async function loadSundayFeedbackSummary(
  deps: SummaryLoadDeps,
  input: { serviceDate?: string | null } = {}
): Promise<SummaryLoadResult> {
  if (!sundayFeedbackSummaryActive(deps.flags, deps.env)) return { status: "off" };
  const now = deps.now?.() ?? new Date();
  const serviceDate = input.serviceDate ?? feedbackSunday(now);
  if (!isSundayDate(serviceDate)) return { status: "invalid_date" };
  const orgId = await deps.store.missioOrgId();
  if (!orgId) return { status: "no_org" };
  const [invites, feedback, openLink] = await Promise.all([
    deps.store.listInvites(orgId, serviceDate),
    deps.store.listFeedback(orgId, serviceDate),
    deps.store.listOpenLinkFeedback(orgId, serviceDate, serviceDate),
  ]);

  // Team names come from invites.team_name (stored at send time). Lead names
  // are read live from PCO People and never stored.
  const personNames = new Map<string, string | null>();
  let namesPartial = invites.length > 0;
  const auth = pcoBasicAuth(deps.env ?? process.env);
  if (auth && invites.length > 0) {
    try {
      const people = await lookupLeadContacts(
        invites.map((invite) => invite.pco_person_id),
        auth,
        deps.pco
      );
      // Names only. Phones from the same read are dropped here.
      for (const [id, person] of people) personNames.set(id, person.name);
      namesPartial = false;
    } catch {
      console.error("[missio-sunday-feedback] summary names unavailable");
    }
  }

  return {
    status: "ok",
    summary: buildSundayFeedbackSummary({
      serviceDate,
      serviceDateLabel: serviceDateLabel(serviceDate),
      invites,
      feedback,
      openLink,
      personNames,
      namesPartial,
    }),
  };
}
