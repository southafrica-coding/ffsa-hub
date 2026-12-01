/**
 * Copied from src/lib/missio/pco-notify/board.ts @70ca087e (Hub Backend
 * feat/missio-pco-notify). Swap these for `import type` from that module
 * once it lands on this branch. Do not add src/lib/missio/pco-notify/ here.
 *
 * There is no `no_phone` state: Backend does not store it. Jack dropped
 * reminders, so there is no reminder state either.
 */

export type BoardRequestStatus = "queued" | "sent" | "delivered" | "read" | "failed";
export type BoardWritebackStatus = "pending" | "succeeded" | "failed" | "unconfirmed";

export type NotifyBoardState =
  | "pending"
  | "messaged"
  | "awaiting_reason"
  | "accepted"
  | "declined"
  | "failed";

export type NotifyBoardItem = {
  assignmentId: string;
  state: NotifyBoardState;
  /** Newest change on this row (PCO status, request, tap or write back). */
  updatedAt: string;
  planId: string;
  planStartsAt: string | null;
  pcoPersonId: string;
  pcoTeamId: string | null;
  pcoTeamName: string | null;
  positionName: string | null;
  /** PCO's own status, the source of truth: U unconfirmed, C confirmed, D declined. */
  pcoStatus: "U" | "C" | "D";
  declineReason: string | null;
  /** Latest WhatsApp request we sent, or null when none was sent. */
  request: { status: BoardRequestStatus; at: string } | null;
  /** Latest Accept/Decline tap, or null. */
  reply: { kind: "accept" | "decline"; at: string } | null;
  /** A Decline tap is still waiting for its reason (up to 15 minutes). */
  awaitingReason: boolean;
  /** Latest write back to PCO, or null. */
  writeback: { action: "accept" | "decline"; status: BoardWritebackStatus; at: string } | null;
};

export type NotifyBoard = {
  /** PCO_WA_NOTIFY_ENABLED. While false the tables stay empty. */
  enabled: boolean;
  generatedAt: string;
  /** True when more than MAX_ASSIGNMENTS rows matched and the list was cut. */
  truncated: boolean;
  items: NotifyBoardItem[];
};

export const NOTIFY_STATE_ORDER: NotifyBoardState[] = [
  "pending",
  "messaged",
  "awaiting_reason",
  "failed",
  "declined",
  "accepted",
];

export function notifyStateLabel(state: NotifyBoardState): string {
  switch (state) {
    case "pending":
      return "Not messaged yet";
    case "messaged":
      return "Messaged";
    case "awaiting_reason":
      return "Declined, waiting for reason";
    case "accepted":
      return "Accepted";
    case "declined":
      return "Declined";
    case "failed":
      return "Couldn't send";
    default:
      return "Unknown";
  }
}

/** True when Planning Center already shows the status we tried to write back. */
export function writebackMatchesPco(item: Pick<NotifyBoardItem, "writeback" | "pcoStatus">): boolean {
  const writeback = item.writeback;
  if (!writeback) return false;
  return (
    (writeback.action === "accept" && item.pcoStatus === "C") ||
    (writeback.action === "decline" && item.pcoStatus === "D")
  );
}

const FAILED_WRITEBACK_LABEL = "Not saved to Planning Center";
const FAILED_UNCONFIRMED_LABEL = "Couldn't confirm in Planning Center";
const FAILED_REQUEST_LABEL = "Couldn't send";
const MATCHING_DECLINE_NOTE = "Their reason may not be in Planning Center";

const FAILED_LABEL_ORDER = [FAILED_REQUEST_LABEL, FAILED_WRITEBACK_LABEL, FAILED_UNCONFIRMED_LABEL];

/** Same recency rule as Backend stateOf: the write-back counts if it is at least as new as the request. */
export function writebackIsCurrent(item: Pick<NotifyBoardItem, "request" | "writeback">): boolean {
  const writeback = item.writeback;
  if (!writeback) return false;
  return !item.request || writeback.at >= item.request.at;
}

/**
 * Pill / group label for one row. Label failed rows by cause: a failed
 * request is "Couldn't send"; a failed write-back is "Not saved to Planning
 * Center"; an unconfirmed write-back, when PCO does not already match, is
 * "Couldn't confirm in Planning Center".
 */
export function notifyItemLabel(item: NotifyBoardItem): string {
  if (item.state !== "failed") return notifyStateLabel(item.state);
  const writeback = item.writeback;
  const writebackCounts = Boolean(
    writeback && (writeback.status === "failed" || writeback.status === "unconfirmed") && writebackIsCurrent(item)
  );
  if (writebackCounts && writeback) {
    return writeback.status === "unconfirmed" ? FAILED_UNCONFIRMED_LABEL : FAILED_WRITEBACK_LABEL;
  }
  return FAILED_REQUEST_LABEL;
}

/**
 * Extra line under the pill. Never repeats the pill, and never says
 * "Not saved to Planning Center" when Planning Center already matches a
 * decline — the decline is there, but the reason may not be.
 *
 * Uses the same recency rule as Backend stateOf: a write-back only counts
 * when it is at least as new as the request, so a stale note never sits
 * under "Messaged" or "Couldn't send".
 *
 * When the volunteer's tap and Planning Center disagree (C after a Decline
 * write-back, or D after an Accept write-back), the note names the tap
 * rather than contradicting the pill.
 */
export function writebackNote(item: NotifyBoardItem): string | null {
  const writeback = item.writeback;
  if (!writeback || writeback.status === "pending" || writeback.status === "succeeded") return null;
  if (!writebackIsCurrent(item)) return null;
  const tap = writeback.action === "decline" ? "Decline" : "Accept";
  let note: string | null;
  if (writebackMatchesPco(item)) {
    note = writeback.action === "decline" ? MATCHING_DECLINE_NOTE : null;
  } else if (item.pcoStatus === "C" || item.pcoStatus === "D") {
    note =
      writeback.status === "unconfirmed"
        ? `Couldn't confirm their ${tap} in Planning Center`
        : `Their ${tap} wasn't saved to Planning Center`;
  } else if (writeback.status === "unconfirmed") {
    note = FAILED_UNCONFIRMED_LABEL;
  } else {
    note = FAILED_WRITEBACK_LABEL;
  }
  return note && note !== notifyItemLabel(item) ? note : null;
}

/** Lowercase the first letter only, so "Planning Center" stays capitalised. */
export function formatNotifyCountLabel(label: string): string {
  if (!label) return label;
  return label.charAt(0).toLowerCase() + label.slice(1);
}

export function writebackNeedsNote(item: NotifyBoardItem): boolean {
  return writebackNote(item) != null;
}

/** Quiet delivery line for a request that reached WhatsApp. */
export function requestDeliveryLabel(status: BoardRequestStatus | null | undefined): string | null {
  if (status === "sent") return "Sent";
  if (status === "delivered") return "Delivered";
  if (status === "read") return "Read";
  return null;
}

/** Query-string plan filter: digits only, otherwise omit. */
export function parseNotifyPlanId(value: string | null | undefined): string | null {
  if (value == null || value === "") return null;
  return /^\d{1,20}$/.test(value) ? value : null;
}

export function itemsForPlan(items: readonly NotifyBoardItem[], planId: string | null): NotifyBoardItem[] {
  if (!planId) return [...items];
  return items.filter((item) => item.planId === planId);
}

export function itemsForTeam(
  items: readonly NotifyBoardItem[],
  pcoTeamId: string,
  planId: string | null
): NotifyBoardItem[] {
  return itemsForPlan(items, planId).filter((item) => item.pcoTeamId === pcoTeamId);
}

export type NotifyNameSource = { pcoPersonId: string; name: string };

/**
 * Slim a roster member down to the keys the client board may receive.
 * Contacts, blockouts and decline reasons stay on the server.
 */
export function notifyNameSources<T extends { pcoPersonId: string; name: string }>(
  members: readonly T[]
): NotifyNameSource[] {
  return members.map(({ pcoPersonId, name }) => ({ pcoPersonId, name }));
}

/** Join a roster name by pcoPersonId. Never return a raw id. */
export function joinNotifyName(item: Pick<NotifyBoardItem, "pcoPersonId">, members: readonly NotifyNameSource[]): string {
  const match = members.find((member) => member.pcoPersonId === item.pcoPersonId);
  const name = match?.name?.trim();
  return name || "Unknown volunteer";
}

export type NotifyBoardGroup = {
  state: NotifyBoardState;
  label: string;
  items: NotifyBoardItem[];
};

function failedLabelRank(label: string): number {
  const index = FAILED_LABEL_ORDER.indexOf(label);
  return index === -1 ? FAILED_LABEL_ORDER.length : index;
}

export function notifyGroupTestId(group: Pick<NotifyBoardGroup, "state" | "label">): string {
  if (group.state !== "failed") return `notify-group-${group.state}`;
  if (group.label === FAILED_WRITEBACK_LABEL) return "notify-group-failed-writeback";
  if (group.label === FAILED_UNCONFIRMED_LABEL) return "notify-group-failed-unconfirmed";
  return "notify-group-failed";
}

export function groupNotifyItems(items: readonly NotifyBoardItem[]): NotifyBoardGroup[] {
  const groups: NotifyBoardGroup[] = [];
  for (const state of NOTIFY_STATE_ORDER) {
    const inState = items.filter((item) => item.state === state);
    if (inState.length === 0) continue;
    if (state !== "failed") {
      groups.push({ state, label: notifyStateLabel(state), items: inState });
      continue;
    }
    const byLabel = new Map<string, NotifyBoardItem[]>();
    for (const item of inState) {
      const label = notifyItemLabel(item);
      const list = byLabel.get(label);
      if (list) list.push(item);
      else byLabel.set(label, [item]);
    }
    const labels = [...byLabel.keys()].sort((a, b) => failedLabelRank(a) - failedLabelRank(b));
    for (const label of labels) {
      groups.push({ state, label, items: byLabel.get(label)! });
    }
  }
  return groups;
}

export function countByState(
  items: readonly NotifyBoardItem[]
): Array<{ state: NotifyBoardState; label: string; count: number }> {
  return groupNotifyItems(items).map((group) => ({
    state: group.state,
    label: group.label,
    count: group.items.length,
  }));
}

export function countByTeam(
  items: readonly NotifyBoardItem[]
): Array<{ pcoTeamId: string | null; pcoTeamName: string | null; count: number; byState: Array<{ state: NotifyBoardState; count: number }> }> {
  const keys: string[] = [];
  const buckets = new Map<string, NotifyBoardItem[]>();
  for (const item of items) {
    const key = item.pcoTeamId ?? `name:${item.pcoTeamName ?? ""}`;
    if (!buckets.has(key)) {
      keys.push(key);
      buckets.set(key, []);
    }
    buckets.get(key)!.push(item);
  }
  return keys.map((key) => {
    const list = buckets.get(key)!;
    return {
      pcoTeamId: list[0]!.pcoTeamId,
      pcoTeamName: list[0]!.pcoTeamName,
      count: list.length,
      byState: countByState(list),
    };
  });
}

export function shouldRenderNotify(board: NotifyBoard | null | undefined, items: readonly NotifyBoardItem[]): boolean {
  return Boolean(board && board.enabled && items.length > 0);
}
