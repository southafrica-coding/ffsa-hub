// OPS Building Access: the Olarm client. PHASE 4 IS STUBBED.
//
// Only a MOCK exists. It holds no token and makes no network call. The real
// client (REST https://api.olarm.com/api/v4: GET /devices/{id},
// POST /devices/{id}/actions with { actionCmd: "area-arm" | "area-disarm" |
// "area-stay", actionNum }) is built once Jack supplies the token through
// the secret box as OLARM_API_TOKEN. Until then getOlarmClient() always
// returns the mock, on every deployment.

import type { AlarmAreaState, AlarmCommand } from "./types";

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

/** Always the mock until phase 4 lands. */
export function getOlarmClient(initial?: Record<number, AlarmAreaState["state"]>): OlarmClient {
  return createMockOlarmClient(initial);
}
