/**
 * Client fetch for GET /api/missio/sundays/notify?plan=<digits>.
 *
 * TODO: once Hub Backend's src/lib/missio/pco-notify/board.ts lands on this
 * branch, re-export NotifyBoard types from there (`import type`) and keep
 * only this fetch helper in the UI tree. Do not add src/lib/missio/pco-notify/
 * here. The API returns `enabled`; there is no UI copy of PCO_WA_NOTIFY_ENABLED.
 */
import {
  parseNotifyPlanId,
  type NotifyBoard,
} from "./sundays-notify-types";

export type FetchNotifyBoard = (planId?: string | null, init?: RequestInit) => Promise<NotifyBoard | null>;

/**
 * Load the notify board for pastors and team leaders (MISSIO_NOTIFY_BOARD_ROLES). Returns null on any non-200, a network
 * error, or a payload we cannot read — callers render nothing and never show
 * server text.
 */
export const fetchNotifyBoard: FetchNotifyBoard = async (planId, init = {}) => {
  const plan = parseNotifyPlanId(planId ?? null);
  const path = plan ? `/api/missio/sundays/notify?plan=${encodeURIComponent(plan)}` : "/api/missio/sundays/notify";
  try {
    const response = await fetch(path, { cache: "no-store", ...init });
    if (!response.ok) return null;
    const body = (await response.json()) as Partial<NotifyBoard>;
    if (!body || typeof body !== "object" || typeof body.enabled !== "boolean" || !Array.isArray(body.items)) {
      return null;
    }
    return body as NotifyBoard;
  } catch {
    return null;
  }
};
