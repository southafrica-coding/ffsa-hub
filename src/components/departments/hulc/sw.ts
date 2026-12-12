/**
 * Registers public/hulc-sw.js for one HULC area. The worker only ever controls its scope
 * (the public card, or the signed-in follow-up pages), never the rest of the Hub, and never
 * caches /api/ responses.
 */

export const HULC_SW_URL = "/hulc-sw.js";

/** The public connect card: /connect/hulc/<token>. */
export const HULC_CONNECT_SW_SCOPE = "/connect/hulc/";
/**
 * The signed-in service, registered with this scope. No trailing slash on purpose: a scope of
 * ".../follow-up/" would not control the follow-up home itself ("/departments/hulk/follow-up").
 * A bare prefix would also match "/departments/hulk/follow-up-anything", so the worker (and
 * isInFollowUpScope) only treats the exact path, or paths under "follow-up/", as its own.
 */
export const HULC_FOLLOW_UP_SW_SCOPE = "/departments/hulk/follow-up";

/** Exactly the follow-up home, or a page under it. Never a sibling path that shares the prefix. */
export function isInFollowUpScope(pathname: string): boolean {
  return pathname === HULC_FOLLOW_UP_SW_SCOPE || pathname.startsWith(`${HULC_FOLLOW_UP_SW_SCOPE}/`);
}

type SwNavigator = { serviceWorker?: Pick<ServiceWorkerContainer, "register"> };

/**
 * Resolves to the registration, or null when service workers aren't supported, the page isn't
 * a secure context, or registration fails (e.g. the script isn't reachable). Never throws.
 */
export async function registerHulcServiceWorker(
  scope: string,
  nav: SwNavigator | undefined = typeof navigator === "undefined" ? undefined : (navigator as SwNavigator)
): Promise<ServiceWorkerRegistration | null> {
  if (!nav || !nav.serviceWorker || typeof nav.serviceWorker.register !== "function") return null;
  try {
    return await nav.serviceWorker.register(HULC_SW_URL, { scope });
  } catch {
    return null;
  }
}
