import "server-only";
import { pcoBasicAuth } from "@/lib/missio/serve-join/pco-client";
import type { PcoServicesDeps, PcoSundaysConfig } from "@/lib/missio/serve-join/pco-services";
import { sundayFeedbackActive, type SundayFeedbackFlags } from "../flags";
import { fetchTeamDirectory, lookupLeadContacts } from "./recipients";
import { feedbackSunday, isSundayDate, serviceDateLabel } from "./schedule";
import type { SundayFeedbackStore } from "./store";
import { buildSundayFeedbackSummary, type SundayFeedbackSummary } from "./summary";

export type SummaryLoadDeps = {
  store: SundayFeedbackStore;
  loadConfig: () => Promise<PcoSundaysConfig | null>;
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
 * Missio pastor. Reads 472 through the service-role store (FORCE RLS), and
 * team and lead names live from Planning Center; if PCO can't be read the
 * summary still loads, with names null and namesPartial true.
 */
export async function loadSundayFeedbackSummary(
  deps: SummaryLoadDeps,
  input: { serviceDate?: string | null } = {}
): Promise<SummaryLoadResult> {
  if (!sundayFeedbackActive(deps.flags)) return { status: "off" };
  const now = deps.now?.() ?? new Date();
  const serviceDate = input.serviceDate ?? feedbackSunday(now);
  if (!isSundayDate(serviceDate)) return { status: "invalid_date" };
  const orgId = await deps.store.missioOrgId();
  if (!orgId) return { status: "no_org" };
  const [invites, feedback] = await Promise.all([
    deps.store.listInvites(orgId, serviceDate),
    deps.store.listFeedback(orgId, serviceDate),
  ]);

  const teamNames = new Map<string, string | null>();
  const personNames = new Map<string, string | null>();
  let namesPartial = invites.length > 0;
  const auth = pcoBasicAuth(deps.env ?? process.env);
  if (auth && invites.length > 0) {
    try {
      const config = await deps.loadConfig();
      if (config) {
        const [teams, people] = await Promise.all([
          fetchTeamDirectory(config, auth, deps.pco),
          lookupLeadContacts(
            invites.map((invite) => invite.pco_person_id),
            auth,
            deps.pco
          ),
        ]);
        for (const [id, team] of teams) teamNames.set(id, team.name);
        // Names only. Phones from the same read are dropped here.
        for (const [id, person] of people) personNames.set(id, person.name);
        namesPartial = false;
      }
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
      teamNames,
      personNames,
      namesPartial,
    }),
  };
}
