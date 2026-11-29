import { serveTeamLabel } from "@/lib/missio/serve-teams";

/** team id → yes/no. Missing keys are unanswered. */
export type ServedBeforeMap = Record<string, boolean>;

export function cleanServedBefore(teamIds: string[], raw?: ServedBeforeMap | null): ServedBeforeMap {
  const out: ServedBeforeMap = {};
  if (!raw) return out;
  for (const id of teamIds) {
    if (typeof raw[id] === "boolean") out[id] = raw[id];
  }
  return out;
}

/** Empty maps store as null so unanswered stays unanswered. */
export function servedBeforeForStore(teamIds: string[], raw?: ServedBeforeMap | null): ServedBeforeMap | null {
  const cleaned = cleanServedBefore(teamIds, raw);
  return Object.keys(cleaned).length > 0 ? cleaned : null;
}

export function parseServedBefore(value: unknown): ServedBeforeMap | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out: ServedBeforeMap = {};
  for (const [id, answer] of Object.entries(value as Record<string, unknown>)) {
    if (typeof answer === "boolean") out[id] = answer;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Leader-board / confirmation label. Only annotates an answered yes or no. */
export function teamLabelWithServedBefore(
  teamId: string,
  served?: ServedBeforeMap | null,
  label: string = serveTeamLabel(teamId)
): string {
  if (served?.[teamId] === true) return `${label} (served before)`;
  if (served?.[teamId] === false) return `${label} (not before)`;
  return label;
}
