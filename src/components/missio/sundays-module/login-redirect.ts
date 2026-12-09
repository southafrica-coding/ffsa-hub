/** Sign-in URLs that send a visitor back to the Sundays page they asked for. */

import { firstSearchParam } from "./tabs-model";

export type LoginSearchParams = Record<string, string | string[] | undefined>;

/**
 * A same-site path: starts with a single '/', not a scheme-relative or
 * protocol URL. Used so ?redirect= cannot point off the Hub.
 */
export function isSameSitePath(path: string): boolean {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//")) return false;
  if (path.includes("\\") || path.includes("://")) return false;
  return true;
}

function searchString(searchParams?: LoginSearchParams | null): string {
  if (!searchParams) return "";
  const query = new URLSearchParams();
  for (const [key, raw] of Object.entries(searchParams)) {
    const value = firstSearchParam(raw);
    if (value) query.set(key, value);
  }
  const serialized = query.toString();
  return serialized ? `?${serialized}` : "";
}

/**
 * `/login?redirect=<encoded path+search>` for Backend #838. `path` is the
 * page's route (no query). Search params are unwrapped to their first value
 * and empty values are dropped. The encoded target is always a same-site
 * path starting with a single '/'.
 */
export function loginRedirectHref(path: string, searchParams?: LoginSearchParams | null): string {
  const route = (isSameSitePath(path) ? path : "/missio/sundays").split("#")[0]!.split("?")[0]!;
  const target = `${route}${searchString(searchParams)}`;
  return `/login?redirect=${encodeURIComponent(target)}`;
}
