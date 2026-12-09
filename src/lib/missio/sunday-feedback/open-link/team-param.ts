import type { SundayFeedbackTeamKind } from "../teams";
import { isTeamKind } from "./validate";

/**
 * The team a reminder link carries: /missio/sunday-feedback/open?sunday=…&team=<teamKey>.
 * Returns the key only when it is exactly one of the nine team keys; anything else
 * (missing, unknown, wrong case, repeated, padded) is ignored and the form starts
 * with no team chosen. Never throws and never echoes the raw value.
 */
export function teamFromParam(value: string | string[] | undefined | null): SundayFeedbackTeamKind | "" {
  const first = Array.isArray(value) ? value[0] : value;
  if (Array.isArray(value) && value.length > 1) return "";
  return isTeamKind(first) ? first : "";
}
