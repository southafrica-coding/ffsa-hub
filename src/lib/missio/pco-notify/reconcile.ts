// ────────────────────────────────────────────────────────────
// Missio PCO → WhatsApp scheduling request — one cycle
// ────────────────────────────────────────────────────────────
// Server only. Run by the 5-minute cron and after a PCO plan webhook:
//   1. read the next future plans' team_members (GET only),
//   2. mirror them into missio_pco_assignments; anyone no longer on a
//      plan is soft-removed (removed_from_pco_at), never deleted,
//   3. send the request template to each due row with a Missio thread
//      that isn't opted out (once per plan_person_id + notification_sent_at),
//   4. finish declines whose 15-minute reason wait is over.
// Does nothing while PCO_WA_NOTIFY_ENABLED is off.

import { PcoServicesUnavailableError } from "../serve-join/pco-services";
import { nowOf, type NotifyDeps } from "./deps";
import { fetchFuturePlans, fetchPcoContacts, requestDue, requestKey } from "./detect";
import { STALE_WRITEBACK_MS, finishExpiredDeclines, retryUnconfirmedAccepts, tellSweptDeclines } from "./inbound";
import { sendRequest } from "./send";
import { REQUEST_TEMPLATE, requestValues } from "./templates";
import type { AssignmentRow } from "./types";

/** At most this many requests per cycle; the rest go next cycle. */
export const MAX_REQUESTS_PER_CYCLE = 40;

export type SkipReason = "no_phone" | "no_thread" | "opted_out" | "not_approved";

export type CycleResult =
  | { status: "disabled" | "not_configured" | "no_org" | "pco_unavailable" }
  | {
      status: "ok";
      plans: number;
      tracked: number;
      removed: number;
      due: number;
      sent: number;
      failed: number;
      skipped: Record<SkipReason, number>;
      declinesFinished: number;
      acceptsRetried: number;
      writebacksSwept: number;
    };

export { STALE_WRITEBACK_MS } from "./inbound";

export async function runNotifyCycle(deps: NotifyDeps, options: { serviceTypeId: string | null }): Promise<CycleResult> {
  if (!deps.enabled) return { status: "disabled" };
  if (!deps.pcoAuth || !options.serviceTypeId || !deps.config) return { status: "not_configured" };
  const orgId = await deps.store.missioOrgId();
  if (!orgId) return { status: "no_org" };
  const now = nowOf(deps);
  const at = now.toISOString();

  let future;
  try {
    future = await fetchFuturePlans(options.serviceTypeId, deps.pcoAuth, deps.pco);
  } catch (error) {
    if (error instanceof PcoServicesUnavailableError) return { status: "pco_unavailable" };
    throw error;
  }

  let tracked = 0;
  let removed = 0;
  const rows: AssignmentRow[] = [];
  for (const plan of future.plans) {
    const stored = await deps.store.upsertAssignments(orgId, plan.assignments, at);
    tracked += stored.length;
    rows.push(...stored);
    removed += await deps.store.markRemoved(orgId, plan.planId, plan.assignments.map((a) => a.planPersonId), at);
  }

  const skipped: Record<SkipReason, number> = { no_phone: 0, no_thread: 0, opted_out: 0, not_approved: 0 };
  let sent = 0;
  let failed = 0;

  const dueRows: AssignmentRow[] = [];
  for (const row of rows) {
    if (!requestDue(row, now)) continue;
    if (await deps.store.ledgerKeyExists(requestKey(row))) continue;
    dueRows.push(row);
    if (dueRows.length >= MAX_REQUESTS_PER_CYCLE) break;
  }

  if (dueRows.length > 0) {
    const loaded = await deps.loadTemplates();
    const template = loaded.ok
      ? (loaded.templates.find((t) => t.name === REQUEST_TEMPLATE.name && t.language === REQUEST_TEMPLATE.language && !t.blockedReason) ?? null)
      : null;
    if (!template) {
      skipped.not_approved = dueRows.length;
    } else {
      let contacts = new Map<string, { firstName: string | null; e164: string | null }>();
      try {
        contacts = await fetchPcoContacts(dueRows.map((r) => r.pcoPersonId), deps.pcoAuth, deps.pco);
      } catch {
        // People unreachable: nobody is messaged this cycle; the next one retries.
        console.error("[missio-pco-notify] people read failed");
      }
      for (const row of dueRows) {
        const contact = contacts.get(row.pcoPersonId);
        if (!contact?.e164) {
          skipped.no_phone += 1;
          continue;
        }
        // Consent (plan default): only people who already have a Missio thread.
        const thread = await deps.wa.findThread(orgId, contact.e164);
        if (!thread) {
          skipped.no_thread += 1;
          continue;
        }
        if (thread.opted_out_at) {
          skipped.opted_out += 1;
          continue;
        }
        const outcome = await sendRequest(deps, {
          assignment: row,
          thread,
          template,
          values: requestValues({
            firstName: contact.firstName,
            planStartsAt: row.planStartsAt,
            positionName: row.positionName,
            teamName: row.pcoTeamName,
          }),
          idempotencyKey: requestKey(row),
        });
        if (outcome === "sent") sent += 1;
        else if (outcome === "failed") failed += 1;
      }
    }
  }

  // A stuck pending writeback blocks the assignment (one pending each), so
  // clear it before the retries: a swept Accept counts as a failed attempt.
  const swept = await deps.store.failStaleWritebacks(orgId, new Date(now.getTime() - STALE_WRITEBACK_MS).toISOString());
  const writebacksSwept = swept.length;
  if (writebacksSwept > 0) console.warn("[missio-pco-notify] swept stale pending writebacks", writebacksSwept);
  // A swept Decline isn't retried: tell them it didn't go through.
  await tellSweptDeclines(deps, swept);
  // Accepts first: a decline whose time is up never posts over a newer Accept anyway.
  const acceptsRetried = await retryUnconfirmedAccepts(deps, orgId);
  const declinesFinished = await finishExpiredDeclines(deps, orgId);
  return {
    status: "ok",
    plans: future.plans.length,
    tracked,
    removed,
    due: dueRows.length,
    sent,
    failed,
    skipped,
    declinesFinished,
    writebacksSwept,
    acceptsRetried,
  };
}
