/**
 * Sundays data loading. Overview uses Backend's loadMissioSundayPlan.
 * The roster function is not in this mbox yet; this file mirrors
 * loadMissioSundayTeamRoster and will become a re-export when it lands.
 */
import { NextResponse } from "next/server";
import { MISSIO_HOUSE_ROLES, MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";
import { PCO_SUNDAYS_ENABLED } from "@/lib/missio/serve-join/flags";
import {
  loadMissioSundayPlan,
  type LoadSundayOptions,
  type PcoSundayResult as LoaderResult,
} from "@/lib/missio/serve-join/pco-services";
import {
  resultWithServiceTimes,
  type PcoSundayResult,
  type PcoSundayRoster,
  type PcoSundayStatus,
} from "./sundays-types";

export type LoadRosterInput = { teamId: string; planId?: string | null };

export type LoadRosterResult = { response: NextResponse } | { roster: PcoSundayRoster };

function emptyRoster(status: PcoSundayStatus, fetchedAt = new Date(0).toISOString()): PcoSundayRoster {
  return {
    status,
    team: null,
    plan: null,
    plans: [],
    members: [],
    partial: false,
    fetchedAt,
  };
}

type BackendServices = {
  loadMissioSundayTeamRoster?: (input: LoadRosterInput) => Promise<LoadRosterResult>;
};

/**
 * Server call for the team page. Gate is canAccessMissio (pastor, coach, or
 * house_church_leader) via requireOrgRole(MISSIO_HOUSE_ROLES).
 *
 * Prefer Backend's export when it exists. Until then, refuse safely:
 * flag off → disabled; otherwise unavailable (generic copy, no names).
 */
export async function loadMissioSundayTeamRoster(
  input: LoadRosterInput,
  deps?: {
    requireAccess?: () => Promise<{ response: NextResponse } | { ok: true }>;
    backend?: BackendServices;
    enabled?: boolean;
    now?: string;
  }
): Promise<LoadRosterResult> {
  const enabled = deps?.enabled ?? PCO_SUNDAYS_ENABLED;

  if (deps?.backend?.loadMissioSundayTeamRoster) {
    return deps.backend.loadMissioSundayTeamRoster(input);
  }

  try {
    const services = (await import("@/lib/missio/serve-join/pco-services")) as BackendServices;
    if (typeof services.loadMissioSundayTeamRoster === "function") {
      return services.loadMissioSundayTeamRoster(input);
    }
  } catch {
    // Mirror only — the current mbox does not export this function.
  }

  const access = deps?.requireAccess
    ? await deps.requireAccess()
    : await requireOrgRole(MISSIO_SLUG, MISSIO_HOUSE_ROLES);
  if ("response" in access) return { response: access.response };

  if (!enabled) return { roster: emptyRoster("disabled", deps?.now ?? new Date().toISOString()) };
  return { roster: emptyRoster("unavailable", deps?.now ?? new Date().toISOString()) };
}

export async function loadSundaysBoard(
  options: LoadSundayOptions = {}
): Promise<{ enabled: false } | { enabled: true; result: PcoSundayResult }> {
  const enabled = options.enabled ?? PCO_SUNDAYS_ENABLED;
  if (!enabled) return { enabled: false };
  const result: LoaderResult = await loadMissioSundayPlan(options);
  return { enabled: true, result: resultWithServiceTimes(result) };
}

export { MISSIO_HOUSE_ROLES as MISSIO_SUNDAYS_ROLES };
