// ────────────────────────────────────────────────────────────
// Missio PCO → WhatsApp scheduling request — accept / decline writeback
// ────────────────────────────────────────────────────────────
// Server only. POST …/people/{person}/schedules/{plan_person_id}/accept or
// /decline, then re-read the plan's team_members row to confirm. The
// Schedule id is the PlanPerson id.
//
// NEVER LIVE IN THIS PR. Nothing reaches fetch unless `enabled` is true,
// and the only caller passes PCO_WA_NOTIFY_ENABLED, which is hard off.
// Writeback on behalf of a volunteer is unproven: Jack has to OK a test
// POST on a throwaway volunteer first (plan §6.3). Tests use a fake fetch.
//
// One POST per call; no retry loop. If PCO answers 2xx but the row hasn't
// changed, the result is "unconfirmed" and the volunteer is told to use
// Planning Center (plan §3).

import {
  PCO_SERVICES,
  PCO_SERVICES_FETCH_TIMEOUT_MS,
  PcoServicesUnavailableError,
  realClock,
  sharedLimiter,
  type PcoServicesDeps,
} from "../serve-join/pco-services";
import { fetchTeamMemberStatus } from "./detect";
import type { AssignmentRow, WritebackPatch } from "./types";

export type WritebackRequest = {
  assignment: Pick<AssignmentRow, "serviceTypeId" | "planId" | "planPersonId" | "pcoPersonId" | "canAcceptPartial">;
  action: "accept" | "decline";
  reason: string | null;
};

export type WritebackOutcome = WritebackPatch & {
  /** What PCO's row says afterwards, when it could be read. */
  observed: { pcoStatus: "U" | "C" | "D"; declineReason: string | null } | null;
};

export function writebackUrl(input: Pick<WritebackRequest["assignment"], "pcoPersonId" | "planPersonId">, action: "accept" | "decline"): string {
  return `${PCO_SERVICES}/people/${encodeURIComponent(input.pcoPersonId)}/schedules/${encodeURIComponent(input.planPersonId)}/${action}`;
}

/** The JSON body. Accept is empty (can_accept_partial is false on every Missio row). */
export function writebackBody(action: "accept" | "decline", reason: string | null): string | undefined {
  if (action === "accept") return undefined;
  return JSON.stringify({ data: { type: "ScheduleDecline", attributes: { reason: (reason ?? "").slice(0, 1000) } } });
}

const fail = (httpStatus: number | null, errorTitle: string): WritebackOutcome => ({
  status: "failed",
  httpStatus,
  errorTitle,
  confirmedAt: null,
  observed: null,
});

export async function writeBackToPco(
  request: WritebackRequest,
  options: { enabled: boolean; auth: string | null; deps?: PcoServicesDeps; now?: () => Date }
): Promise<WritebackOutcome> {
  if (!options.enabled) return fail(null, "Writeback is off.");
  if (!options.auth) return fail(null, "Planning Center isn't configured.");
  // A split-time accept needs declined_plan_times: more than two buttons. Not in v1.
  if (request.action === "accept" && request.assignment.canAcceptPartial) return fail(null, "This plan needs a partial accept in Planning Center.");

  const deps = options.deps ?? {};
  const fetchImpl = deps.fetchImpl ?? fetch;
  const limiter = deps.limiter ?? sharedLimiter;
  const now = options.now ?? (() => new Date());

  let httpStatus: number;
  try {
    await limiter.take();
    const body = writebackBody(request.action, request.reason);
    const response = await fetchImpl(writebackUrl(request.assignment, request.action), {
      method: "POST",
      headers: {
        Authorization: options.auth,
        Accept: "application/vnd.api+json",
        ...(body ? { "Content-Type": "application/vnd.api+json" } : {}),
      },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(PCO_SERVICES_FETCH_TIMEOUT_MS),
    });
    httpStatus = response.status;
  } catch (error) {
    if (error instanceof PcoServicesUnavailableError) return fail(error.status ?? 429, "Planning Center is busy.");
    return fail(null, "Planning Center couldn't be reached.");
  }
  if (httpStatus < 200 || httpStatus >= 300) {
    console.error(`[missio-pco-notify] writeback refused (${httpStatus})`);
    return fail(httpStatus, `Planning Center answered ${httpStatus}.`);
  }

  let observed: WritebackOutcome["observed"] = null;
  try {
    observed = await fetchTeamMemberStatus(request.assignment, options.auth, {
      fetchImpl,
      limiter,
      clock: deps.clock ?? realClock,
    });
  } catch {
    observed = null;
  }
  const want = request.action === "accept" ? "C" : "D";
  if (observed?.pcoStatus === want) {
    return { status: "succeeded", httpStatus, errorTitle: null, confirmedAt: now().toISOString(), observed };
  }
  return {
    status: "unconfirmed",
    httpStatus,
    errorTitle: observed ? "Planning Center accepted the request but the schedule didn't change." : "Couldn't re-read the schedule.",
    confirmedAt: null,
    observed,
  };
}
