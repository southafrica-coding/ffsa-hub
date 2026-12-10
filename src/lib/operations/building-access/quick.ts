// r10: what the /alarm quick page shows. Pure, so it is tested on its own.
// The server still re-checks every press (service.ts alarmAction); this
// only decides what to draw.

import { ownMember, viewerAlarmAllowed } from "./rules";
import type { AlarmAreaState, AlarmCommand, AlarmControl, Snapshot } from "./types";

/** The quick page offers only these three. Sleep stays on the full OPS screen. */
export const QUICK_COMMANDS = ["arm", "stay", "disarm"] as const satisfies readonly AlarmCommand[];
export type QuickCommand = (typeof QUICK_COMMANDS)[number];

export type QuickView =
  | { kind: "no_access"; reason: "not_on_list" | "not_onboarded" }
  | { kind: "not_connected" }
  | { kind: "ready"; areas: AlarmAreaState[]; control: Exclude<AlarmControl, "off"> };

/**
 * No access first (nothing about the alarm is shown), then "not connected",
 * then only the areas this deployment may control (snap.areas is already
 * OLARM_AREAS-filtered on the server by liveAreas).
 */
export function quickAlarmView(snap: Pick<Snapshot, "viewer" | "members" | "areas" | "alarmControl">): QuickView {
  const me = ownMember(snap.viewer, snap.members);
  if (!viewerAlarmAllowed(snap.viewer, snap.members)) return { kind: "no_access", reason: me ? "not_onboarded" : "not_on_list" };
  if (snap.alarmControl === "off") return { kind: "not_connected" };
  return { kind: "ready", areas: snap.areas, control: snap.alarmControl };
}

/** The body the quick page posts: the same shape the OPS alarm screen posts. */
export function quickAlarmBody(command: QuickCommand, area: number) {
  return { command, area, confirm: command === "disarm" };
}

export const QUICK_STATE_WORDS: Record<string, string> = {
  armed: "Armed",
  disarmed: "Disarmed",
  notready: "Not ready (a zone is open)",
  stay: "Stay (perimeter)",
  sleep: "Sleep",
  partial: "Part-armed",
  pending: "Counting down",
  alarm: "IN ALARM",
  unknown: "Unknown",
};

/** localStorage key for the dismissed "Add to Home Screen" hint. */
export const A2HS_HINT_KEY = "ffsa.alarm.a2hs-hint.dismissed.v1";

/**
 * Show the iOS "Add to Home Screen" hint? Only in iPhone/iPad Safari (other
 * iOS browsers can't add a home-screen app the same way), not when already
 * opened from the home screen, and not once dismissed.
 */
export function shouldShowA2hsHint(o: { userAgent: string; standalone: boolean; dismissed: boolean; touchMac?: boolean }): boolean {
  if (o.standalone || o.dismissed) return false;
  const ios = /iPhone|iPad|iPod/.test(o.userAgent) || o.touchMac === true;
  const safari = /Safari\//.test(o.userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(o.userAgent);
  return ios && safari;
}
