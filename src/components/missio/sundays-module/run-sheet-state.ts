import type { RunSheet, RunSheetResult } from "@/lib/missio/serve-join/pco-plan-items";
import { loginRedirectHref, type LoginSearchParams } from "./login-redirect";

export type RunSheetProblem =
  | "loading"
  | "no_upcoming_plan"
  | "disabled"
  | "not_configured"
  | "unavailable"
  | "unauthenticated"
  | "forbidden";

export type RunSheetState = { kind: "ok"; sheet: RunSheet } | { kind: RunSheetProblem };

/** A 200 result from loadMissioSundayRunSheet / GET /api/missio/sundays/run-sheet. */
export function runSheetStateFromResult(result: RunSheetResult | null | undefined): RunSheetState {
  switch (result?.status) {
    case "ok":
      return result.runSheet && Array.isArray(result.runSheet.items) && result.runSheet.plan
        ? { kind: "ok", sheet: result.runSheet }
        : { kind: "no_upcoming_plan" };
    case "no_upcoming_plan":
    case "disabled":
    case "not_configured":
      return { kind: result.status };
    default:
      return { kind: "unavailable" };
  }
}

/** A non-200 response. Server text is never shown. */
export function runSheetStateFromStatus(status: number): RunSheetState {
  if (status === 401) return { kind: "unauthenticated" };
  if (status === 403) return { kind: "forbidden" };
  return { kind: "unavailable" };
}

export const RUN_SHEET_COPY: Record<RunSheetProblem, { title: string; body: string[] }> = {
  loading: { title: "Loading this Sunday’s run sheet…", body: [] },
  no_upcoming_plan: {
    title: "No run sheet yet.",
    body: [
      "Planning Center has no future Missio Sunday plan to show. When the next plan is published, the order of service will appear here.",
    ],
  },
  disabled: {
    title: "The run sheet isn’t turned on yet.",
    body: [
      "When Planning Center Sundays are turned on in the Hub, this tab will show the next Sunday’s order of service, song keys and running times.",
    ],
  },
  not_configured: {
    title: "Sundays aren’t linked yet.",
    body: [
      "When Planning Center is connected, this tab will show the next Sunday’s order of service, song keys and running times.",
      "Planning Center isn’t connected to the Hub yet, so there’s nothing to show.",
    ],
  },
  unavailable: {
    title: "We couldn’t load this Sunday’s plan.",
    body: ["Planning Center didn’t respond. Try again in a few minutes."],
  },
  unauthenticated: {
    title: "Sign in required.",
    body: ["You’re not signed in. Sign in to see this Sunday’s run sheet."],
  },
  forbidden: {
    title: "You don’t have access.",
    body: ["The run sheet is for Missio pastors, coaches, house church leaders and team leaders."],
  },
};

/** 401 on the Run sheet page follows the other module pages to /login?redirect=. */
export function runSheetPageDecision(
  out: { response: { status: number } } | { result: Parameters<typeof runSheetStateFromResult>[0] },
  path = "/missio/sundays/run-sheet",
  searchParams?: LoginSearchParams,
): { redirectTo: string } | { state: RunSheetState } {
  if ("response" in out) {
    if (out.response.status === 401) return { redirectTo: loginRedirectHref(path, searchParams) };
    return { state: runSheetStateFromStatus(out.response.status) };
  }
  return { state: runSheetStateFromResult(out.result) };
}
