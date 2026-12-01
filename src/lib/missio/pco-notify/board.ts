// ────────────────────────────────────────────────────────────
// Missio PCO → WhatsApp scheduling request — leader read view
// ────────────────────────────────────────────────────────────
// Read-only. Active Missio pastors and team leaders only: the route checks
// has_org_role (MISSIO_NOTIFY_BOARD_ROLES) and users.is_active first, and the
// reads run on the caller's own client so 461's RLS applies as well (461's
// SELECT policies must list the same roles, or a team leader sees an empty
// board). No names or
// phone numbers live in these tables; the board joins names from the roster
// by pcoPersonId. Soft-removed assignments are left out.

import { PCO_WA_NOTIFY_ENABLED } from "./flags";

/**
 * Who may open the board: the same audience as the Sundays roster
 * (MISSIO_SUNDAY_ROSTER_ROLES), per Jack on 30 Nov 2026. Not scoped to one
 * PCO team yet.
 */
export const MISSIO_NOTIFY_BOARD_ROLES = ["pastor", "team_leader"] as const;

const DIGITS = /^\d{1,20}$/;
const MAX_ASSIGNMENTS = 500;
const ID_CHUNK = 100;
/** A plan that started up to this long ago still shows (Sunday afternoon). */
const RECENT_MS = 12 * 60 * 60 * 1000;

export type BoardRequestStatus = "queued" | "sent" | "delivered" | "read" | "failed";
export type BoardWritebackStatus = "pending" | "succeeded" | "failed" | "unconfirmed";

/**
 * One summary state for the board. PCO's status wins; otherwise what we sent.
 * "pending": tracked, no request sent yet (not due, no WhatsApp thread, opted
 * out or flag off; the reason isn't stored). "awaiting_reason": tapped Decline,
 * reason not in yet.
 */
export type NotifyBoardState = "pending" | "messaged" | "awaiting_reason" | "accepted" | "declined" | "failed";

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

type AssignmentDbRow = {
  id: string;
  updated_at: string;
  plan_id: string;
  plan_starts_at: string | null;
  pco_person_id: string;
  pco_team_id: string | null;
  pco_team_name: string | null;
  position_name: string | null;
  pco_status: "U" | "C" | "D";
  decline_reason: string | null;
};
type MessageDbRow = {
  assignment_id: string;
  direction: "out" | "in";
  kind: string;
  status: string;
  created_at: string;
  status_at: string | null;
};
type WritebackDbRow = {
  assignment_id: string;
  action: "accept" | "decline";
  status: BoardWritebackStatus;
  requested_at: string;
  confirmed_at: string | null;
};

export class NotifyBoardError extends Error {
  constructor() {
    super("notify_board_unavailable");
    this.name = "NotifyBoardError";
  }
}

const later = (a: string, b: string) => (a > b ? a : b);

/** Pure: one item per assignment, newest message/writeback per kind wins. */
export function buildNotifyBoard(
  assignments: readonly AssignmentDbRow[],
  messages: readonly MessageDbRow[],
  writebacks: readonly WritebackDbRow[],
  opts: { enabled: boolean; now: Date; truncated: boolean }
): NotifyBoard {
  const byId = new Map<string, NotifyBoardItem>();
  for (const a of assignments) {
    byId.set(a.id, {
      assignmentId: a.id,
      state: "pending",
      updatedAt: a.updated_at,
      planId: a.plan_id,
      planStartsAt: a.plan_starts_at,
      pcoPersonId: a.pco_person_id,
      pcoTeamId: a.pco_team_id,
      pcoTeamName: a.pco_team_name,
      positionName: a.position_name,
      pcoStatus: a.pco_status,
      declineReason: a.decline_reason,
      request: null,
      reply: null,
      awaitingReason: false,
      writeback: null,
    });
  }
  const latestDeclineTap = new Map<string, { at: string; waiting: boolean }>();
  for (const m of messages) {
    const item = byId.get(m.assignment_id);
    if (!item) continue;
    if (m.direction === "out" && m.kind === "request") {
      if (!item.request || m.created_at > item.request.at) {
        item.request = { status: m.status as BoardRequestStatus, at: m.created_at };
      }
    } else if (m.direction === "in" && (m.kind === "accept" || m.kind === "decline")) {
      if (!item.reply || m.created_at > item.reply.at) item.reply = { kind: m.kind, at: m.created_at };
      if (m.kind === "decline") {
        const prev = latestDeclineTap.get(m.assignment_id);
        if (!prev || m.created_at > prev.at) {
          latestDeclineTap.set(m.assignment_id, { at: m.created_at, waiting: m.status === "received" });
        }
      }
    }
  }
  for (const [id, tap] of latestDeclineTap) {
    const item = byId.get(id)!;
    // Waiting only while the decline is still the latest tap and nothing was written back after it.
    item.awaitingReason =
      tap.waiting && item.reply?.kind === "decline" && item.reply.at === tap.at && item.pcoStatus === "U";
  }
  for (const w of writebacks) {
    const item = byId.get(w.assignment_id);
    if (!item) continue;
    const at = w.confirmed_at ? later(w.confirmed_at, w.requested_at) : w.requested_at;
    if (!item.writeback || w.requested_at > item.writeback.at || at > item.writeback.at) {
      item.writeback = { action: w.action, status: w.status, at };
    }
  }
  for (const item of byId.values()) {
    if (item.writeback && item.writeback.status !== "pending") item.awaitingReason = false;
    item.state = stateOf(item);
    for (const at of [item.request?.at, item.reply?.at, item.writeback?.at]) {
      if (at && at > item.updatedAt) item.updatedAt = at;
    }
  }
  return {
    enabled: opts.enabled,
    generatedAt: opts.now.toISOString(),
    truncated: opts.truncated,
    items: [...byId.values()],
  };
}

function stateOf(item: NotifyBoardItem): NotifyBoardState {
  if (item.pcoStatus === "C") return "accepted";
  if (item.pcoStatus === "D") return "declined";
  if (item.awaitingReason) return "awaiting_reason";
  // Only a finished, unsuccessful write back counts as failed (pending is
  // still in flight), and only if nothing newer was sent after it.
  const wb = item.writeback;
  if (wb && (wb.status === "failed" || wb.status === "unconfirmed") && (!item.request || wb.at >= item.request.at)) return "failed";
  if (item.request?.status === "failed" && (!wb || item.request.at >= wb.at)) return "failed";
  if (item.request) return "messaged";
  return "pending";
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

function chunks<T>(rows: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}

/**
 * Load the board on the caller's own (RLS) client. `planId` narrows to one
 * PCO plan and must be digits. Throws NotifyBoardError on any DB error.
 */
export async function loadNotifyBoard(
  client: Client,
  orgId: string,
  opts: { planId?: string | null; now?: Date; enabled?: boolean } = {}
): Promise<NotifyBoard> {
  const now = opts.now ?? new Date();
  const enabled = opts.enabled ?? PCO_WA_NOTIFY_ENABLED;
  let query = client
    .from("missio_pco_assignments")
    .select("id,updated_at,plan_id,plan_starts_at,pco_person_id,pco_team_id,pco_team_name,position_name,pco_status,decline_reason")
    .eq("org_id", orgId)
    .is("removed_from_pco_at", null)
    .gte("plan_starts_at", new Date(now.getTime() - RECENT_MS).toISOString());
  if (opts.planId) query = query.eq("plan_id", opts.planId);
  const { data, error } = await query
    .order("plan_starts_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(MAX_ASSIGNMENTS + 1);
  if (error) {
    console.error("[missio-pco-notify] board assignments read failed", error.code ?? "db");
    throw new NotifyBoardError();
  }
  const rows = (data ?? []) as AssignmentDbRow[];
  const truncated = rows.length > MAX_ASSIGNMENTS;
  const assignments = rows.slice(0, MAX_ASSIGNMENTS);
  const ids = assignments.map((a) => a.id);

  const messages: MessageDbRow[] = [];
  const writebacks: WritebackDbRow[] = [];
  for (const part of chunks(ids, ID_CHUNK)) {
    const [m, w] = await Promise.all([
      client
        .from("missio_pco_wa_messages")
        .select("assignment_id,direction,kind,status,created_at,status_at")
        .eq("org_id", orgId)
        .in("assignment_id", part)
        .in("kind", ["request", "accept", "decline"]),
      client
        .from("missio_pco_writebacks")
        .select("assignment_id,action,status,requested_at,confirmed_at")
        .eq("org_id", orgId)
        .in("assignment_id", part),
    ]);
    if (m.error || w.error) {
      console.error("[missio-pco-notify] board history read failed", (m.error ?? w.error)?.code ?? "db");
      throw new NotifyBoardError();
    }
    messages.push(...((m.data ?? []) as MessageDbRow[]));
    writebacks.push(...((w.data ?? []) as WritebackDbRow[]));
  }
  return buildNotifyBoard(assignments, messages, writebacks, { enabled, now, truncated });
}

/** Query-string plan filter: digits only, otherwise invalid. */
export function parseBoardPlanId(value: string | null): { ok: true; planId: string | null } | { ok: false } {
  if (value === null || value === "") return { ok: true, planId: null };
  return DIGITS.test(value) ? { ok: true, planId: value } : { ok: false };
}
