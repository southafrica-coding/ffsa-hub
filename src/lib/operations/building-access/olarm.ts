// OPS Building Access: the Olarm client. PHASE 4 IS STUBBED.
//
// Only a MOCK exists. It holds no token and makes no network call. The real
// client (REST https://api.olarm.com/api/v4: GET /devices/{id},
// POST /devices/{id}/actions with { actionCmd: "area-arm" | "area-disarm" |
// "area-stay", actionNum }) is built once Jack supplies the token through
// the secret box as OLARM_API_TOKEN.
//
// PRODUCTION (S5): the mock never runs there. With OPS_ACCESS_ALARM_ENABLED
// unset, getOlarmClient() returns null — the buttons are hidden and the
// server refuses. With it set to "1" (only once the real client and token
// exist), it returns the real client; until that is written, a client that
// always answers "not connected", never "done".

import { isProductionEnv } from "./demo";
import type { AlarmAreaState, AlarmCommand, AlarmControl } from "./types";

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>;
export const ALARM_ENABLED_ENV = "OPS_ACCESS_ALARM_ENABLED";

export type OlarmResult = { ok: true; state: AlarmAreaState["state"] } | { ok: false; error: string };

export interface OlarmClient {
  readonly mock: boolean;
  areaState(area: number): Promise<AlarmAreaState["state"]>;
  action(command: AlarmCommand, area: number): Promise<OlarmResult>;
}

/** Olarm's action names, kept here so the real client can't drift from them. */
export const OLARM_ACTION: Record<AlarmCommand, string> = { arm: "area-arm", disarm: "area-disarm", stay: "area-stay" };

const AFTER: Record<AlarmCommand, AlarmAreaState["state"]> = { arm: "armed", disarm: "disarmed", stay: "stay" };

/** In-memory alarm. Starts from the given states; never touches the network. */
export function createMockOlarmClient(initial: Record<number, AlarmAreaState["state"]> = {}): OlarmClient {
  const states = new Map<number, AlarmAreaState["state"]>(Object.entries(initial).map(([k, v]) => [Number(k), v]));
  return {
    mock: true,
    async areaState(area) {
      return states.get(area) ?? "unknown";
    },
    async action(command, area) {
      if (!Number.isInteger(area) || area < 1) return { ok: false, error: "Unknown area" };
      states.set(area, AFTER[command]);
      return { ok: true, state: AFTER[command] };
    },
  };
}

/** Production with the flag on, before the real client exists: never "done". */
export function createNotConnectedOlarmClient(): OlarmClient {
  return {
    mock: false,
    async areaState() {
      return "unknown";
    },
    async action() {
      return { ok: false, error: "Olarm isn't connected yet" };
    },
  };
}

/** What the alarm screen may do on this deployment. */
export function alarmControlFor(env: Env = process.env): AlarmControl {
  if (!isProductionEnv(env)) return "mock";
  return env[ALARM_ENABLED_ENV] === "1" ? "live" : "off";
}

/** The mock off production; on production null (off) or the not-yet-connected client. */
export function getOlarmClient(initial?: Record<number, AlarmAreaState["state"]>, env: Env = process.env): OlarmClient | null {
  const control = alarmControlFor(env);
  if (control === "off") return null;
  if (control === "live") return createNotConnectedOlarmClient();
  return createMockOlarmClient(initial);
}
