import "server-only";
import { storedTeamName } from "./team-name";
import { previewWritesDisabled } from "@/lib/preview-writes";
import { pcoBasicAuth } from "@/lib/missio/serve-join/pco-client";
import {
  PcoServicesUnavailableError,
  type PcoServicesDeps,
  type PcoSundaysConfig,
} from "@/lib/missio/serve-join/pco-services";
import { sundayFeedbackActive, sundayFeedbackSummaryActive, type SundayFeedbackFlags } from "../flags";
import {
  loadLastSundayRecipients,
  lookupLeadContacts,
  type LeadContact,
} from "./recipients";
import { REMIND_MIN_GAP_MS, feedbackSunday, inStepWindow, inviteExpiresAt, serviceDateLabel } from "./schedule";
import { SundayFeedbackNotInstalledError, type InviteRow, type SundayFeedbackStore } from "./store";
import { summaryCounts, type SummaryCounts } from "./summary";
import { newSundayFeedbackToken, sundayFeedbackLink } from "./token";
import { teamLabel, type PreparedSender, type SundayFeedbackSender } from "./whatsapp";

/**
 * The three scheduled steps. Each is idempotent: running it twice (or two
 * runs at once) never sends anyone a second message, because every send is
 * claimed with a conditional UPDATE first (store.ts) and only the run whose
 * claim matched sends. A failed WhatsApp send undoes its claim, so the next
 * run retries it.
 *
 * Off (no reads, no writes, no PCO or WhatsApp calls) unless both env
 * flags are the exact string "true". Preview
 * deployments (which share the production database) never send.
 *
 * Results carry counts only: no names, phones, person ids or tokens.
 */

type Env = Readonly<Record<string, string | undefined>>;

export type RunDeps = {
  store: SundayFeedbackStore;
  sender: SundayFeedbackSender;
  /** PCO Sundays config (team map). Null when it couldn't be read. */
  loadConfig: () => Promise<PcoSundaysConfig | null>;
  pco?: PcoServicesDeps;
  env?: Env;
  now?: () => Date;
  flags?: SundayFeedbackFlags;
  newToken?: () => { raw: string; hash: string };
};

export type RunStatus =
  | "off"
  | "preview"
  | "not_time"
  | "not_configured"
  | "not_ready"
  | "template_unavailable"
  | "no_org"
  | "unavailable"
  | "not_installed"
  | "no_plan"
  | "error"
  | "done";

export type SendCounts = {
  /** Leads selected from the plan (send) or invites due a reminder (remind). */
  due: number;
  sent: number;
  /** Already sent, reminded, submitted, expired or cancelled. */
  alreadyDone: number;
  noPhone: number;
  optedOut: number;
  /** Opt-out check failed; left for the next run. */
  optOutUnknown: number;
  failed: number;
  /** Another run claimed it first. */
  raced: number;
};

export type SendRunResult = { status: RunStatus; serviceDate: string | null; counts: SendCounts | null };
export type SummaryRunResult = { status: RunStatus; serviceDate: string | null; counts: SummaryCounts | null };

const zero = (): SendCounts => ({ due: 0, sent: 0, alreadyDone: 0, noPhone: 0, optedOut: 0, optOutUnknown: 0, failed: 0, raced: 0 });
const early = (status: RunStatus, serviceDate: string | null = null): SendRunResult => ({ status, serviceDate, counts: null });

function failure(error: unknown, serviceDate: string | null): SendRunResult {
  if (error instanceof SundayFeedbackNotInstalledError) return early("not_installed", serviceDate);
  if (error instanceof PcoServicesUnavailableError) return early("unavailable", serviceDate);
  console.error("[missio-sunday-feedback] run failed", error instanceof Error ? error.name : "unknown");
  return early("error", serviceDate);
}

type Gate =
  | { ok: false; result: SendRunResult }
  | { ok: true; now: Date; serviceDate: string; auth: string; env: Env; sender: PreparedSender };

async function gate(deps: RunDeps, step: "send" | "remind"): Promise<Gate> {
  if (!sundayFeedbackActive(deps.flags, deps.env)) return { ok: false, result: early("off") };
  const env = deps.env ?? process.env;
  if (previewWritesDisabled(env as NodeJS.ProcessEnv)) return { ok: false, result: early("preview") };
  const now = deps.now?.() ?? new Date();
  if (!inStepWindow(step, now)) return { ok: false, result: early("not_time") };
  const serviceDate = feedbackSunday(now);
  const auth = pcoBasicAuth(env);
  if (!auth) return { ok: false, result: early("not_configured", serviceDate) };
  const prepared = await deps.sender.prepare(step);
  if (!prepared.ok) {
    return { ok: false, result: early(prepared.reason === "template_unavailable" ? "template_unavailable" : "not_ready", serviceDate) };
  }
  return { ok: true, now, serviceDate, auth, env, sender: prepared.sender };
}


async function deliver(
  deps: RunDeps,
  g: Extract<Gate, { ok: true }>,
  orgId: string,
  invite: InviteRow,
  contact: LeadContact | undefined,
  teamName: string | null | undefined,
  counts: SendCounts,
  claim: (token: { raw: string; hash: string }, at: string) => Promise<boolean>,
  revert: (token: { raw: string; hash: string }) => Promise<void>
): Promise<void> {
  const e164 = contact?.e164;
  if (!e164) {
    counts.noPhone += 1;
    return;
  }
  const opt = await deps.sender.optOutState(orgId, e164);
  if (opt === "unknown") {
    counts.optOutUnknown += 1;
    return;
  }
  if (opt === "out") {
    await deps.store.cancel(invite.id);
    counts.optedOut += 1;
    return;
  }
  const token = (deps.newToken ?? newSundayFeedbackToken)();
  const at = (deps.now?.() ?? new Date()).toISOString();
  if (!(await claim(token, at))) {
    counts.raced += 1;
    return;
  }
  let outcome: Awaited<ReturnType<PreparedSender["send"]>>;
  try {
    outcome = await g.sender.send(e164, {
      firstName: contact?.firstName ?? "there",
      teamName: teamLabel(teamName),
      dateLabel: serviceDateLabel(invite.service_date),
      link: sundayFeedbackLink(token.raw, g.env),
    });
  } catch {
    outcome = { ok: false, reason: "graph_error", code: null };
  }
  if (outcome.ok) {
    counts.sent += 1;
    return;
  }
  console.error("[missio-sunday-feedback] WhatsApp send failed", outcome.code ?? outcome.reason);
  await revert(token);
  counts.failed += 1;
}

/** Monday 08:00 SAST: one personal link to each confirmed lead on last Sunday's plan. */
export async function runSundayFeedbackSend(deps: RunDeps): Promise<SendRunResult> {
  const g = await gate(deps, "send");
  if (!g.ok) return g.result;
  try {
    const orgId = await deps.store.missioOrgId();
    if (!orgId) return early("no_org", g.serviceDate);
    const config = await deps.loadConfig();
    if (!config) return early("unavailable", g.serviceDate);
    const found = await loadLastSundayRecipients(g.serviceDate, config, g.auth, deps.pco);
    if (found.status === "no_plan") return early("no_plan", g.serviceDate);

    await deps.store.ensureInvites(
      found.leads.map((lead) => ({
        orgId,
        serviceDate: g.serviceDate,
        pcoPlanId: lead.pcoPlanId,
        pcoTeamId: lead.pcoTeamId,
        pcoPersonId: lead.pcoPersonId,
        hubTeamId: lead.hubTeamId,
        teamName: lead.teamName,
        position: lead.position,
      }))
    );
    await deps.store.expireStale(orgId, g.now.toISOString());

    const leadByKey = new Map(found.leads.map((lead) => [`${lead.pcoTeamId}:${lead.pcoPersonId}`, lead]));
    const invites = (await deps.store.listInvites(orgId, g.serviceDate)).filter(
      (invite) => invite.pco_plan_id === found.planId && leadByKey.has(`${invite.pco_team_id}:${invite.pco_person_id}`)
    );
    const counts = zero();
    counts.due = found.leads.length;
    const pending = invites.filter((invite) => invite.status === "pending");
    counts.alreadyDone = invites.length - pending.length;
    if (pending.length === 0) return { status: "done", serviceDate: g.serviceDate, counts };

    const contacts = await lookupLeadContacts(
      pending.map((invite) => invite.pco_person_id),
      g.auth,
      deps.pco
    );
    const expiresAt = inviteExpiresAt(g.serviceDate);
    for (const invite of pending) {
      await deliver(
        deps,
        g,
        orgId,
        invite,
        contacts.get(invite.pco_person_id),
        // The stored team_name (inserted now or on an earlier run), so a PCO
        // rename before a retried send can't differ from the reminder, form and summary.
        storedTeamName(invite.team_name),
        counts,
        (token, at) => deps.store.claimSend(invite.id, { tokenHash: token.hash, expiresAt, at }),
        (token) => deps.store.revertSend(invite.id, { tokenHash: token.hash })
      );
    }
    return { status: "done", serviceDate: g.serviceDate, counts };
  } catch (error) {
    return failure(error, g.serviceDate);
  }
}

/**
 * Monday 18:00 SAST: a fresh link to every lead who was sent one for last
 * Sunday and hasn't replied (status "sent" only: submitted, reminded, expired
 * and cancelled invites are skipped, and so is anyone whose link went out in
 * the last REMIND_MIN_GAP_MS, e.g. a retried Monday send).
 */
export async function runSundayFeedbackRemind(deps: RunDeps): Promise<SendRunResult> {
  const g = await gate(deps, "remind");
  if (!g.ok) return g.result;
  try {
    const orgId = await deps.store.missioOrgId();
    if (!orgId) return early("no_org", g.serviceDate);
    await deps.store.expireStale(orgId, g.now.toISOString());
    const invites = await deps.store.listInvites(orgId, g.serviceDate);
    const recent = g.now.getTime() - REMIND_MIN_GAP_MS;
    const due = invites.filter(
      (invite) =>
        invite.status === "sent" &&
        invite.token_hash &&
        invite.expires_at &&
        !(invite.sent_at && Date.parse(invite.sent_at) > recent)
    );
    const counts = zero();
    counts.due = due.length;
    counts.alreadyDone = invites.length - due.length;
    if (due.length === 0) return { status: "done", serviceDate: g.serviceDate, counts };

    const contacts = await lookupLeadContacts(
      due.map((invite) => invite.pco_person_id),
      g.auth,
      deps.pco
    );
    for (const invite of due) {
      const oldHash = invite.token_hash!;
      const oldExpiresAt = invite.expires_at!;
      await deliver(
        deps,
        g,
        orgId,
        invite,
        contacts.get(invite.pco_person_id),
        // The name stored at send time (team_name), so the invite and the reminder match.
        storedTeamName(invite.team_name),
        counts,
        // Same expiry: a reminder doesn't extend the link's life.
        (token, at) => deps.store.claimRemind(invite.id, { oldHash, tokenHash: token.hash, expiresAt: oldExpiresAt, at }),
        (token) => deps.store.revertRemind(invite.id, { tokenHash: token.hash, oldHash, oldExpiresAt })
      );
    }
    return { status: "done", serviceDate: g.serviceDate, counts };
  } catch (error) {
    return failure(error, g.serviceDate);
  }
}

/**
 * Tuesday 08:00 SAST: the pastors' summary is ready. Runs when the WhatsApp
 * feedback is active OR the open link is on. Sends nothing (no Slack,
 * no WhatsApp): pastors read it on the Hub through
 * GET /api/missio/sunday-feedback-summary. This step only reports counts, so
 * the cron log shows whether anyone is still missing.
 */
export async function runSundayFeedbackSummary(
  deps: Pick<RunDeps, "store" | "now" | "flags" | "env">
): Promise<SummaryRunResult> {
  // The read side: on with the WhatsApp feedback OR the open link. Sends nothing either way.
  if (!sundayFeedbackSummaryActive(deps.flags, deps.env)) return { status: "off", serviceDate: null, counts: null };
  const now = deps.now?.() ?? new Date();
  if (!inStepWindow("summary", now)) return { status: "not_time", serviceDate: null, counts: null };
  const serviceDate = feedbackSunday(now);
  try {
    const orgId = await deps.store.missioOrgId();
    if (!orgId) return { status: "no_org", serviceDate, counts: null };
    const [invites, feedback, openLink] = await Promise.all([
      deps.store.listInvites(orgId, serviceDate),
      deps.store.listFeedback(orgId, serviceDate),
      deps.store.listOpenLinkFeedback(orgId, serviceDate, serviceDate),
    ]);
    return { status: "done", serviceDate, counts: summaryCounts(invites, feedback, openLink) };
  } catch (error) {
    const result = failure(error, serviceDate);
    return { status: result.status, serviceDate, counts: null };
  }
}
