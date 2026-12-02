import { formatSastTime, isFuture } from "@/lib/missio/volunteers/team-feedback/time";
import type { FeedbackTeam } from "@/lib/missio/volunteers/team-feedback/types";
import type { RemindChannel, RemindErrorCode, RemindResult, RemindSkipReason } from "./remind-client";

/**
 * Per-team Remind button state. The cooldown is enforced on the server
 * (6h per team per Sunday); we mirror nextAllowedAt so the button stays
 * off until then. When the GET has no lastRemindedAt / nextAllowedAt, the
 * POST response carries the state for this session.
 */
export type RemindState =
  | { kind: "idle"; lastRemindedAt: string | null }
  | { kind: "sending" }
  | { kind: "reminded"; remindedAt: string; nextAllowedAt: string | null; channels: RemindChannel[]; skipped: RemindSkipReason[] }
  | { kind: "cooldown"; lastRemindedAt: string | null; nextAllowedAt: string | null }
  | { kind: "unavailable"; code: "not_enabled" | "not_deployed" }
  | { kind: "answered" }
  | { kind: "error"; code: RemindErrorCode };

export function initialRemindState(team: Pick<FeedbackTeam, "lastRemindedAt" | "nextAllowedAt">, now: Date): RemindState {
  if (isFuture(team.nextAllowedAt, now)) {
    if (team.lastRemindedAt) {
      return { kind: "reminded", remindedAt: team.lastRemindedAt, nextAllowedAt: team.nextAllowedAt, channels: [], skipped: [] };
    }
    return { kind: "cooldown", lastRemindedAt: null, nextAllowedAt: team.nextAllowedAt };
  }
  return { kind: "idle", lastRemindedAt: team.lastRemindedAt };
}

export function applyRemindResult(result: RemindResult): RemindState {
  if (result.ok) {
    return {
      kind: "reminded",
      remindedAt: result.remindedAt,
      nextAllowedAt: result.nextAllowedAt,
      channels: result.channels,
      skipped: result.skipped,
    };
  }
  switch (result.code) {
    case "not_enabled":
    case "not_deployed":
      return { kind: "unavailable", code: result.code };
    case "cooldown":
      return { kind: "cooldown", lastRemindedAt: null, nextAllowedAt: result.nextAllowedAt };
    case "already_submitted":
      return { kind: "answered" };
    default:
      return { kind: "error", code: result.code };
  }
}

/** Feature-wide states: one team hearing "not on" / "not deployed" turns every button off. */
export function isFeatureWide(state: RemindState): state is Extract<RemindState, { kind: "unavailable" }> {
  return state.kind === "unavailable";
}

export function remindDisabled(state: RemindState, now: Date): boolean {
  switch (state.kind) {
    case "sending":
    case "unavailable":
    case "answered":
      return true;
    case "reminded":
      return state.nextAllowedAt ? isFuture(state.nextAllowedAt, now) : true;
    case "cooldown":
      // No time from the server: stay off for this session rather than invite a 429.
      return state.nextAllowedAt ? isFuture(state.nextAllowedAt, now) : true;
    default:
      return false;
  }
}

/** The button's own label. Short, so it fits a 390px card. */
export function remindLabel(state: RemindState, now: Date): string {
  if (state.kind === "sending") return "Sending…";
  if (state.kind === "reminded") {
    const at = formatSastTime(state.remindedAt);
    if (remindDisabled(state, now)) return at ? `Reminded at ${at}` : "Reminded";
    return "Remind again";
  }
  if (state.kind === "cooldown" && remindDisabled(state, now)) return "Reminded";
  if (state.kind === "idle" && state.lastRemindedAt) return "Remind again";
  return "Remind";
}
