import "server-only";

// r10: the Alarm shortcut card on Hub Home. Decided on the server, from the
// same rules the alarm route uses, so nobody without alarm control even
// gets the card in their HTML.
//
//   alarm not connected here (alarmControlFor "off") or no areas → hidden
//   Vercel preview (demo, no DB read)                              → shown, marked demo
//   otherwise                                                      → 486's ops_access_alarm_allowed(me)
//
// Any error (486 missing, RPC failure) hides the card. One RPC, no Olarm call.

import { demoWithoutDbRead } from "./demo";
import { alarmAreasFor, alarmControlFor } from "./olarm";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;
type Env = NodeJS.ProcessEnv | Record<string, string | undefined>;

export type AlarmShortcut = { show: false } | { show: true; demo: boolean; areaCount: number };

export const NO_ALARM_SHORTCUT: AlarmShortcut = { show: false };

export async function alarmShortcutFor(client: Client, userId: string | null | undefined, env: Env = process.env): Promise<AlarmShortcut> {
  if (!userId) return NO_ALARM_SHORTCUT;
  const control = alarmControlFor(env);
  const areaCount = alarmAreasFor(env).length;
  if (control === "off" || areaCount === 0) return NO_ALARM_SHORTCUT;
  if (demoWithoutDbRead(env)) return { show: true, demo: true, areaCount };
  try {
    const { data, error } = await client.rpc("ops_access_alarm_allowed", { p_user: userId });
    if (error || data !== true) return NO_ALARM_SHORTCUT;
    return { show: true, demo: control === "mock", areaCount };
  } catch {
    return NO_ALARM_SHORTCUT;
  }
}
