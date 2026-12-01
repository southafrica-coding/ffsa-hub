// ────────────────────────────────────────────────────────────
// Missio PCO → WhatsApp scheduling request — Accept / Decline replies
// ────────────────────────────────────────────────────────────
// Server only. Called for each newly stored inbound WhatsApp message
// BEFORE the serve-join menu (plan "bot collision"). Returns true when the
// message was a scheduling reply and the menu must not answer it.
//
// A tap on the template's quick-reply button arrives as type=button with
// context.id = the request's wamid; that, not a link token, ties it to the
// assignment. Each inbound wamid is handled once (ledger key in:<wamid>).
//
//   Accept  → one writeback (POST accept), then "you're confirmed", or the
//             writeback error. Never claims success PCO didn't show.
//   Decline → ask for a short reason. The next text on that thread within
//             15 minutes (or SKIP) is the reason; after 15 minutes the cron
//             declines without one. Then POST decline and say thanks.
//   PCO already shows C or D → "already recorded", no POST. Except: an
//             Accept after this volunteer's own Decline still goes through.
//
// The latest tap wins (Lead, 30 Nov 2026). A tap only counts on the thread
// the request went to, in the request's org. Accept supersedes any decline
// still waiting for its reason; a decline never posts once a newer Accept
// exists; and an Accept PCO didn't confirm is retried by the cron
// (retryUnconfirmedAccepts) for ACCEPT_RETRY_WINDOW_MS, at most
// MAX_ACCEPT_ATTEMPTS POSTs per tap.
//
// Off (returns false at once, no reads) while PCO_WA_NOTIFY_ENABLED is off.

import type { BotJob } from "../whatsapp/bot/types";
import { nowOf, type NotifyDeps } from "./deps";
import { sendFollowUp } from "./send";
import { COPY, DECLINE_REASON_WAIT_MS, MAX_REASON_LENGTH, isSkip, tappedAnswer } from "./templates";
import type { AssignmentRow, LedgerRow, PendingDecline, SweptWriteback } from "./types";
import { writeBackToPco } from "./writeback";

export type ScheduleReplyJob = Pick<BotJob, "orgId" | "threadId" | "wamid" | "kind" | "text" | "optChange"> & {
  contextWamid?: string | null;
};

/** The body for a reply PCO no longer needs: off the plan, or already answered. Null when nothing to say. */
function settledCopy(assignment: AssignmentRow): string | null {
  if (assignment.removedFromPcoAt) return COPY.noLongerOnPlan;
  if (assignment.pcoStatus !== "U") return COPY.alreadyRecorded(assignment.pcoStatus);
  return null;
}

/**
 * A leader's later decision always wins (Lead, 30 Nov 2026): a sync from PCO
 * changed the status after this tap, so the tap is too old to act on.
 */
const leaderChangedSince = (assignment: AssignmentRow, tap: LedgerRow) =>
  assignment.pcoStatusChangeSource === "sync" &&
  !!assignment.pcoStatusChangedAt &&
  new Date(assignment.pcoStatusChangedAt).getTime() > new Date(tap.createdAt).getTime();

/** Still Unconfirmed in PCO and still on the plan. */
const isOpen = (assignment: AssignmentRow) => !assignment.removedFromPcoAt && assignment.pcoStatus === "U";

/** How long after an Accept tap the cron keeps retrying a POST PCO didn't confirm. */
export const ACCEPT_RETRY_WINDOW_MS = 2 * 60 * 60 * 1000;
/** POSTs per Accept tap, the first one included. */
export const MAX_ACCEPT_ATTEMPTS = 3;

/**
 * A writeback still pending after this long is treated as failed (a crash
 * mid-POST), and an Accept tap still unclaimed after this long is picked up by
 * the retry. It must outlast the longest function that can hold either: the
 * notify cron (maxDuration 60 s) and /api/webhooks/missio/whatsapp (no
 * maxDuration, so the platform default, 300 s). Raise this if either route's
 * maxDuration ever goes above about 9 minutes.
 */
export const STALE_WRITEBACK_MS = 10 * 60 * 1000;
/**
 * Accept is allowed while Unconfirmed, and also when PCO shows Declined
 * because of this volunteer's own Decline: their latest tap before this
 * Accept is a Decline we actually wrote back: processed AND its decline
 * writeback succeeded. A processed tap alone isn't enough (the POST may have
 * failed or been unconfirmed, or PCO already showed D so nothing was POSTed),
 * because then the D came from a leader. The D must also still be that
 * writeback's: a leader who re-set it (D, U, D) made the last change. A tap
 * older than a leader's last status change is refused.
 */
async function openForAccept(deps: NotifyDeps, assignment: AssignmentRow, tap: LedgerRow): Promise<boolean> {
  if (assignment.removedFromPcoAt) return false;
  if (leaderChangedSince(assignment, tap)) {
    // Fails closed. Usually a leader; rarely our own change mirrored as
    // 'sync' (a failed mirror update, or a reconcile from a stale snapshot).
    console.warn("[missio-pco-notify] accept refused: PCO status changed by sync after the tap", assignment.id);
    return false;
  }
  if (assignment.pcoStatus === "U") return true;
  if (assignment.pcoStatus !== "D") return false;
  if (assignment.pcoStatusChangeSource !== "writeback") {
    console.warn("[missio-pco-notify] accept refused: Declined was last set by sync, not our writeback", assignment.id);
    return false;
  }
  const prior = await deps.store.latestTapBefore(assignment.id, tap);
  if (prior?.kind !== "decline" || prior.status !== "processed") return false;
  const writebacks = await deps.store.writebacksForTap(prior.id);
  return writebacks.some((w) => w.action === "decline" && w.status === "succeeded");
}

async function alreadyRecorded(deps: NotifyDeps, assignment: AssignmentRow, threadId: string | null, tapId: string): Promise<void> {
  const body = settledCopy(assignment);
  if (!body) return;
  await sendFollowUp(deps, {
    assignment,
    threadId,
    kind: "already_recorded",
    body,
    idempotencyKey: `already:${tapId}`,
  });
}

/** POST to PCO once for this tap and tell them how it went. */
async function writeBack(
  deps: NotifyDeps,
  input: { assignment: AssignmentRow; tap: LedgerRow; action: "accept" | "decline"; reason: string | null }
): Promise<void> {
  const { assignment, tap, action, reason } = input;
  const writeback = await deps.store.insertWriteback({
    orgId: assignment.orgId,
    assignmentId: assignment.id,
    inboundMessageId: tap.id,
    action,
    reason: action === "decline" ? reason : null,
  });
  // Another POST is in flight for this assignment, or this tap already has a
  // live one. An Accept left without one is picked up by retryUnconfirmedAccepts;
  // tell them once (per tap) so the tap isn't met with silence.
  // A Decline isn't retried, so it asks them to answer again.
  if (!writeback) {
    await sendFollowUp(deps, {
      assignment,
      threadId: tap.threadId,
      kind: "already_recorded",
      body: action === "accept" ? COPY.answerInFlight : COPY.answerAgain,
      idempotencyKey: `in_flight:${tap.id}`,
    });
    return;
  }

  const outcome = await writeBackToPco(
    { assignment, action, reason },
    { enabled: deps.enabled, auth: deps.pcoAuth, deps: deps.pco, now: deps.now }
  );
  await deps.store.finishWriteback(writeback.id, {
    status: outcome.status,
    httpStatus: outcome.httpStatus,
    errorTitle: outcome.errorTitle,
    confirmedAt: outcome.confirmedAt,
  });
  if (outcome.observed) {
    try {
      await deps.store.updateAssignmentFromPco(assignment.id, {
        pcoStatus: outcome.observed.pcoStatus,
        declineReason: outcome.observed.declineReason,
        at: nowOf(deps).toISOString(),
        // Confirmed means PCO now shows what we POSTed: our change, not a leader's.
        ownWriteback: outcome.status === "succeeded",
      });
    } catch (error) {
      // The next reconcile mirrors it as 'sync', which fails closed (later
      // overrides are refused). Still send the follow-up below.
      console.error("[missio-pco-notify] own writeback mirror failed; next sync will stamp it 'sync'", assignment.id, error instanceof Error ? error.name : "unknown");
    }
  }
  const ok = outcome.status === "succeeded";
  // An Accept arrived while this decline was posting: it was told it's being
  // saved and the retry posts it, so don't also say "declined" or "error".
  if (action === "decline" && (await deps.store.acceptTapSince(assignment.id, tap.createdAt, tap.id))) return;
  await sendFollowUp(deps, {
    assignment,
    threadId: tap.threadId,
    kind: ok ? "confirmation" : "writeback_error",
    body: ok ? (action === "accept" ? COPY.confirmed(assignment.planStartsAt, assignment.positionName) : COPY.declined) : COPY.writebackError,
    idempotencyKey: `${ok ? "confirmation" : "writeback_error"}:${tap.id}`,
  });
}

/** Finish a decline that was waiting for its reason. Exactly one caller wins the claim. */
export async function finishDecline(deps: NotifyDeps, pending: PendingDecline, reason: string | null): Promise<boolean> {
  if (!(await deps.store.claimTap(pending.tap.id))) return false;
  // The latest tap wins: an Accept after this Decline means no decline POST.
  if (await deps.store.acceptTapSince(pending.assignment.id, pending.tap.createdAt, pending.tap.id)) {
    await deps.store.updateLedger(pending.tap.id, { status: "ignored" });
    return true;
  }
  const fresh = (await deps.store.getAssignment(pending.assignment.id)) ?? pending.assignment;
  if (!isOpen(fresh) || leaderChangedSince(fresh, pending.tap)) {
    // PCO moved on (a leader changed it, or they were taken off the plan) while
    // we waited. A leader's change wins even when it's back to Unconfirmed.
    if (!fresh.removedFromPcoAt && fresh.pcoStatus === "U") {
      await sendFollowUp(deps, {
        assignment: fresh,
        threadId: pending.tap.threadId,
        kind: "already_recorded",
        body: COPY.leaderUpdated,
        idempotencyKey: `already:${pending.tap.id}`,
      });
      return true;
    }
    await alreadyRecorded(deps, fresh, pending.tap.threadId, pending.tap.id);
    return true;
  }
  await writeBack(deps, { assignment: fresh, tap: pending.tap, action: "decline", reason });
  return true;
}

async function handleTap(deps: NotifyDeps, job: ScheduleReplyJob, answer: "accept" | "decline", contextWamid: string): Promise<boolean> {
  const request = await deps.store.requestByWamid(contextWamid);
  // A reply to some other message, or a tap from a chat the request didn't go
  // to (a forwarded message, another org): not ours, the menu handles it.
  if (!request || request.kind !== "request" || request.threadId !== job.threadId || request.orgId !== job.orgId) return false;
  const assignment = await deps.store.getAssignment(request.assignmentId);
  if (!assignment) return false;

  const saved = await deps.store.insertLedger({
    orgId: assignment.orgId,
    assignmentId: assignment.id,
    threadId: job.threadId,
    direction: "in",
    kind: answer,
    idempotencyKey: `in:${job.wamid}`,
    wamid: job.wamid,
    contextWamid,
    status: "received",
  });
  // A redelivered wamid: handled the first time. Still ours, so the menu stays out.
  if (!saved.inserted || !saved.row) return true;
  const tap = saved.row;

  const open = answer === "accept" ? await openForAccept(deps, assignment, tap) : isOpen(assignment);
  if (!open) {
    await deps.store.updateLedger(tap.id, { status: "ignored" });
    await alreadyRecorded(deps, assignment, job.threadId, tap.id);
    return true;
  }

  if (answer === "accept") {
    if (!(await deps.store.claimTap(tap.id))) return true;
    // A decline still waiting for its reason is overtaken by this Accept.
    await deps.store.supersedeDeclines(assignment.id);
    await writeBack(deps, { assignment, tap, action: "accept", reason: null });
    return true;
  }

  // Decline: the tap stays "received" until the reason (or the timeout) claims it.
  await sendFollowUp(deps, {
    assignment,
    threadId: job.threadId,
    kind: "reason_prompt",
    body: COPY.reasonPrompt,
    idempotencyKey: `reason_prompt:${tap.id}`,
  });
  return true;
}

async function handleReason(deps: NotifyDeps, job: ScheduleReplyJob): Promise<boolean> {
  if (job.kind !== "text" || !job.text) return false;
  const since = new Date(nowOf(deps).getTime() - DECLINE_REASON_WAIT_MS).toISOString();
  const pending = await deps.store.pendingDeclineForThread(job.threadId, since);
  if (!pending) return false;

  // A typed "accept" is an answer, not a reason: treat it as a tap on the
  // same request. A typed "decline" just repeats it: like SKIP, no reason.
  const typed = tappedAnswer(job.text);
  if (typed === "accept" && pending.tap.contextWamid) return handleTap(deps, job, "accept", pending.tap.contextWamid);

  const saved = await deps.store.insertLedger({
    orgId: pending.assignment.orgId,
    assignmentId: pending.assignment.id,
    threadId: job.threadId,
    direction: "in",
    kind: "reason",
    idempotencyKey: `in:${job.wamid}`,
    wamid: job.wamid,
    status: "processed",
  });
  if (!saved.inserted) return true;
  const reason = isSkip(job.text) || typed === "decline" ? null : job.text.replace(/\s+/g, " ").trim().slice(0, MAX_REASON_LENGTH) || null;
  await finishDecline(deps, pending, reason);
  return true;
}

/** True when this message was a scheduling reply (the menu must not answer it). Never throws. */
export async function handleScheduleReply(deps: NotifyDeps, job: ScheduleReplyJob): Promise<boolean> {
  if (!deps.enabled) return false;
  // STOP / START belong to the inbox's opt-out handling.
  if (job.optChange) return false;
  try {
    const answer = tappedAnswer(job.text);
    if (answer && job.contextWamid) return await handleTap(deps, job, answer, job.contextWamid);
    return await handleReason(deps, job);
  } catch (error) {
    console.error("[missio-pco-notify] reply failed", error instanceof Error ? error.name : "unknown");
    return false;
  }
}

/** Cron: declines whose 15 minutes are up go to PCO without a reason. */
export async function finishExpiredDeclines(deps: NotifyDeps, orgId: string): Promise<number> {
  if (!deps.enabled) return 0;
  const before = new Date(nowOf(deps).getTime() - DECLINE_REASON_WAIT_MS).toISOString();
  let done = 0;
  for (const pending of await deps.store.expiredDeclines(orgId, before)) {
    if (await finishDecline(deps, pending, null)) done += 1;
  }
  return done;
}

/**
 * Cron: an Accept PCO didn't confirm (unconfirmed or failed POST, or no POST
 * because a decline was in flight) is posted again while it is still the
 * volunteer's latest answer, PCO doesn't show Accepted, and the tap is
 * younger than ACCEPT_RETRY_WINDOW_MS. At most MAX_ACCEPT_ATTEMPTS POSTs.
 */
export async function retryUnconfirmedAccepts(deps: NotifyDeps, orgId: string): Promise<number> {
  if (!deps.enabled) return 0;
  const since = new Date(nowOf(deps).getTime() - ACCEPT_RETRY_WINDOW_MS).toISOString();
  let retried = 0;
  const taps = await deps.store.acceptTapsSince(orgId, since);
  // Only the newest Accept per assignment (the page is newest first).
  const newest = new Map<string, LedgerRow>();
  for (const tap of taps) if (!newest.has(tap.assignmentId)) newest.set(tap.assignmentId, tap);
  const now = nowOf(deps).getTime();
  for (const tap of newest.values()) {
    const assignment = await deps.store.getAssignment(tap.assignmentId);
    if (!assignment) continue;
    // The service has started: too late to change PCO.
    if (assignment.planStartsAt && new Date(assignment.planStartsAt).getTime() <= now) continue;
    // Same rule as a fresh tap: U, or D from their own Decline just before
    // this Accept. Never over C, a removed row, or a leader's D.
    if (!(await openForAccept(deps, assignment, tap))) {
      // A crash-left Accept that's refused is done: don't let it linger as
      // 'received' and quietly overtake an earlier Decline still waiting.
      if (tap.status === "received" && new Date(tap.createdAt).getTime() <= now - STALE_WRITEBACK_MS) {
        await deps.store.updateLedger(tap.id, { status: "ignored" });
      }
      continue;
    }
    // A newer Decline is their latest answer.
    if (await deps.store.declineTapAfter(assignment.id, tap.createdAt)) continue;
    const attempts = await deps.store.writebacksForTap(tap.id);
    if (attempts.some((w) => w.status === "pending" || w.status === "succeeded")) continue;
    if (attempts.length >= MAX_ACCEPT_ATTEMPTS) continue;
    if (tap.status === "received") {
      // A crash between saving this Accept and claiming it. Once no live
      // handler can still be on it, claim it here as the handler would have.
      if (new Date(tap.createdAt).getTime() > now - STALE_WRITEBACK_MS) continue;
      if (!(await deps.store.claimTap(tap.id))) continue;
      await deps.store.supersedeDeclines(assignment.id);
    }
    await writeBack(deps, { assignment, tap, action: "accept", reason: null });
    retried += 1;
  }
  return retried;
}

/**
 * Cron: a decline whose POST was swept as stale is told how it ended, once
 * (same keys as writeBack's), unless a newer Accept has taken over. If PCO
 * already shows D (the POST landed before the crash) that's "declined",
 * otherwise the error reply. One failure doesn't stop the others.
 */
export async function tellSweptDeclines(deps: NotifyDeps, swept: SweptWriteback[]): Promise<number> {
  let told = 0;
  for (const w of swept) {
    if (w.action !== "decline" || !w.tapId) continue;
    try {
      const tap = await deps.store.getTap(w.tapId);
      const assignment = await deps.store.getAssignment(w.assignmentId);
      if (!tap || !assignment) continue;
      if (await deps.store.acceptTapSince(assignment.id, tap.createdAt, tap.id)) continue;
      const landed = assignment.pcoStatus === "D";
      await sendFollowUp(deps, {
        assignment,
        threadId: tap.threadId,
        kind: landed ? "confirmation" : "writeback_error",
        body: landed ? COPY.declined : COPY.writebackError,
        idempotencyKey: `${landed ? "confirmation" : "writeback_error"}:${tap.id}`,
      });
      told += 1;
    } catch (error) {
      console.error("[missio-pco-notify] swept decline notice failed", w.id, error instanceof Error ? error.name : "unknown");
    }
  }
  return told;
}
