/**
 * Sundays data loading. Re-exports Backend's loadMissioSundayTeamRoster and
 * wraps loadMissioSundayPlan so the board stays dark while the flag is off.
 */
import { isPcoSundaysEnabled } from "@/lib/missio/serve-join/flags";
import {
  loadMissioSundayPlan,
  type LoadSundayOptions,
  type PcoSundayResult,
} from "@/lib/missio/serve-join/pco-services";
import {
  loadMissioSundayTeamRoster,
  MISSIO_SUNDAY_ROSTER_ROLES,
} from "@/lib/missio/serve-join/pco-roster";
import { loadMissioSundayRunSheet, loadRunSheet } from "@/lib/missio/serve-join/pco-plan-items";

export { loadMissioSundayTeamRoster, MISSIO_SUNDAY_ROSTER_ROLES as MISSIO_SUNDAYS_ROLES };
export { loadMissioSundayRunSheet, loadRunSheet };

export async function loadSundaysBoard(
  options: LoadSundayOptions = {}
): Promise<{ enabled: false } | { enabled: true; result: PcoSundayResult }> {
  const enabled = options.enabled ?? isPcoSundaysEnabled(options.env);
  if (!enabled) return { enabled: false };
  const result = await loadMissioSundayPlan(options);
  return { enabled: true, result };
}
