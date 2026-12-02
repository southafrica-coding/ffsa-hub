import "server-only";
import { pcoBasicAuth } from "@/lib/missio/serve-join/pco-client";
import type { PcoServicesDeps } from "@/lib/missio/serve-join/pco-services";
import { sundayFeedbackSummaryActive, type SundayFeedbackFlags } from "../flags";
import { buildFeedbackEntries, type FeedbackEntriesResult } from "./entries";
import { lookupLeadContacts } from "./recipients";
import { ISO_DATE, addDays, feedbackSunday, isSundayDate } from "./schedule";
import type { SundayFeedbackStore } from "./store";

/** About 12 weeks of Sundays. A range wider than this is a 400. */
export const ENTRIES_MAX_DAYS = 91;

export type EntriesLoadDeps = {
  store: SundayFeedbackStore;
  pco?: PcoServicesDeps;
  env?: Readonly<Record<string, string | undefined>>;
  now?: () => Date;
  flags?: SundayFeedbackFlags;
};

export type EntriesQuery = { sunday?: string | null; from?: string | null; to?: string | null };

export type EntriesLoadResult =
  | { status: "off" }
  | { status: "invalid_input" }
  | { status: "no_org" }
  | { status: "ok"; result: FeedbackEntriesResult };

function realDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).toISOString().slice(0, 10) === value;
}

/**
 * Resolve ?sunday= or ?from=&to= (both inclusive). No query: the Sunday this
 * week's feedback is about (feedbackSunday, the same rule as the summary). `sunday`
 * must be a Sunday; a range's ends can be any dates. Null when invalid.
 */
export function resolveEntriesRange(query: EntriesQuery, now: Date): { from: string; to: string } | null {
  const sunday = query.sunday?.trim() || null;
  const from = query.from?.trim() || null;
  const to = query.to?.trim() || null;
  if (sunday) {
    if (from || to || !isSundayDate(sunday)) return null;
    return { from: sunday, to: sunday };
  }
  if (!from && !to) {
    const last = feedbackSunday(now);
    return { from: last, to: last };
  }
  if (!from || !to || !realDate(from) || !realDate(to) || from > to) return null;
  if (addDays(from, ENTRIES_MAX_DAYS) < to) return null;
  return { from, to };
}

/**
 * Invite notes and open-link notes for a Sunday or a date range, merged, with
 * each team's answered state and last reminder. Only call after the caller is
 * checked as an active Missio pastor or org admin. Reads through the
 * service-role store (472 is FORCE RLS). Names of invited leads come live from
 * Planning Center and are never stored; if PCO can't be read the entries still
 * load, with names null and namesPartial true.
 */
export async function loadFeedbackEntries(deps: EntriesLoadDeps, query: EntriesQuery = {}): Promise<EntriesLoadResult> {
  if (!sundayFeedbackSummaryActive(deps.flags, deps.env)) return { status: "off" };
  const now = deps.now?.() ?? new Date();
  const range = resolveEntriesRange(query, now);
  if (!range) return { status: "invalid_input" };
  const orgId = await deps.store.missioOrgId();
  if (!orgId) return { status: "no_org" };

  const [invites, feedback, openLink, reminders] = await Promise.all([
    deps.store.listInvitesRange(orgId, range.from, range.to),
    deps.store.listFeedbackRange(orgId, range.from, range.to),
    deps.store.listOpenLinkFeedback(orgId, range.from, range.to),
    deps.store.listReminders(orgId, range.from, range.to),
  ]);

  const personNames = new Map<string, string | null>();
  let namesPartial = invites.length > 0;
  const auth = pcoBasicAuth(deps.env ?? process.env);
  if (auth && invites.length > 0) {
    try {
      const people = await lookupLeadContacts(
        invites.map((invite) => invite.pco_person_id),
        auth,
        deps.pco,
      );
      // Names only. Phones from the same read are dropped here.
      for (const [id, person] of people) personNames.set(id, person.name);
      namesPartial = false;
    } catch {
      console.error("[missio-sunday-feedback] entries names unavailable");
    }
  }

  return {
    status: "ok",
    result: buildFeedbackEntries({ ...range, invites, feedback, openLink, reminders, now, personNames, namesPartial }),
  };
}
