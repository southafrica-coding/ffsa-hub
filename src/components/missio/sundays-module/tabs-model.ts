/** The Sundays module tabs. Path-based: each tab is its own route under /missio/sundays. */

export type SundaysTabKey = "this-sunday" | "run-sheet" | "volunteers" | "feedback";

export type SundaysTab = { key: SundaysTabKey; href: string; label: string; short: string };

export const SUNDAYS_BASE = "/missio/sundays";

export const SUNDAYS_TABS: readonly SundaysTab[] = [
  { key: "this-sunday", href: SUNDAYS_BASE, label: "This Sunday", short: "This Sunday" },
  { key: "run-sheet", href: `${SUNDAYS_BASE}/run-sheet`, label: "Run sheet", short: "Run sheet" },
  { key: "volunteers", href: `${SUNDAYS_BASE}/volunteers`, label: "Volunteers", short: "Volunteers" },
  // "Team feedback" is "Feedback" below 768px so four segments fit a phone.
  { key: "feedback", href: `${SUNDAYS_BASE}/feedback`, label: "Team feedback", short: "Feedback" },
];

export const SUNDAYS_VOLUNTEERS_HREF = `${SUNDAYS_BASE}/volunteers`;
export const SUNDAYS_FORM_SETTINGS_HREF = `${SUNDAYS_BASE}/volunteers/form`;
export const SUNDAYS_FEEDBACK_HREF = `${SUNDAYS_BASE}/feedback`;

/**
 * Which tabs a viewer sees. This Sunday and Run sheet follow the Sundays gate
 * (the layout only renders tabs for it). Volunteers and Team feedback are
 * pastor-only; Team feedback also needs Sunday feedback switched on.
 */
export function sundaysTabsFor({ pastor, feedback }: { pastor: boolean; feedback: boolean }): SundaysTab[] {
  return SUNDAYS_TABS.filter((tab) => {
    if (tab.key === "volunteers") return pastor;
    if (tab.key === "feedback") return pastor && feedback;
    return true;
  });
}

/** The tab a pathname belongs to. Null for pages without tabs (a team roster). */
export function activeSundaysTab(pathname: string): SundaysTabKey | null {
  const path = (pathname.split("?")[0] ?? "").replace(/\/+$/, "");
  if (path === SUNDAYS_BASE) return "this-sunday";
  const rest = path.startsWith(`${SUNDAYS_BASE}/`) ? path.slice(SUNDAYS_BASE.length + 1) : null;
  if (rest == null) return null;
  const head = rest.split("/")[0];
  if (head === "run-sheet") return "run-sheet";
  if (head === "volunteers") return "volunteers";
  if (head === "feedback") return "feedback";
  return null;
}

/** First value of a Next.js search param, which may arrive as a string[]. */
export function firstSearchParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Old /missio/volunteers?tab=feedback links (and a doubled ?tab= query) bounce
 * to the Feedback tab. Uses the first value, same as the roster page's plan id.
 */
export function volunteersFeedbackRedirect(tab: string | string[] | undefined): string | null {
  return firstSearchParam(tab) === "feedback" ? SUNDAYS_FEEDBACK_HREF : null;
}

/**
 * Volunteers and Feedback keep their UI state when you leave the tab.
 * Subpaths (Form settings, a team roster) are not persisted panels.
 */
export function sundaysPersistedTab(pathname: string): "volunteers" | "feedback" | null {
  const path = (pathname.split("?")[0] ?? "").replace(/\/+$/, "") || "/";
  if (path === SUNDAYS_VOLUNTEERS_HREF) return "volunteers";
  if (path === SUNDAYS_FEEDBACK_HREF) return "feedback";
  return null;
}
