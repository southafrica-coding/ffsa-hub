// ────────────────────────────────────────────────────────────
// Missio PCO → WhatsApp scheduling request — shared types
// ────────────────────────────────────────────────────────────
// Server only. Rows mirror migration 461 (Hub Data). No names or phone
// numbers are stored: a ledger row points at its missio_whatsapp_threads
// row, which holds the number and the STOP opt-out.

export type PcoStatus = "U" | "C" | "D";

/** One PCO PlanPerson as read from a plan's team_members list. */
export type AssignmentInput = {
  serviceTypeId: string;
  planId: string;
  planPersonId: string;
  pcoPersonId: string;
  pcoTeamId: string | null;
  pcoTeamName: string | null;
  positionName: string | null;
  planStartsAt: string | null;
  pcoStatus: PcoStatus;
  prepareNotification: boolean;
  notificationSentAt: string | null;
  declineReason: string | null;
  rescheduleDeclines: string | null;
  canAcceptPartial: boolean;
};

/** missio_pco_assignments, camel-cased. */
export type AssignmentRow = AssignmentInput & {
  id: string;
  orgId: string;
  removedFromPcoAt: string | null;
  /** 461 pco_status_changed_at: when pco_status last changed (NULL until the first change). */
  pcoStatusChangedAt: string | null;
  /** Who made that change: our own confirmed POST, or a sync from PCO (a leader). */
  pcoStatusChangeSource: "writeback" | "sync" | null;
};

export type OutKind = "request" | "confirmation" | "reason_prompt" | "writeback_error" | "already_recorded";
export type InKind = "accept" | "decline" | "reason";
export type OutStatus = "queued" | "sent" | "delivered" | "read" | "failed";
export type InStatus = "received" | "processed" | "ignored";

/** missio_pco_wa_messages, camel-cased. */
export type SweptWriteback = { id: string; assignmentId: string; tapId: string | null; action: "accept" | "decline" };

export type LedgerRow = {
  id: string;
  orgId: string;
  assignmentId: string;
  threadId: string | null;
  direction: "out" | "in";
  kind: OutKind | InKind;
  templateName: string | null;
  notificationSentAt: string | null;
  idempotencyKey: string;
  wamid: string | null;
  contextWamid: string | null;
  status: OutStatus | InStatus;
  createdAt: string;
};

export type LedgerInsert = {
  orgId: string;
  assignmentId: string;
  threadId: string | null;
  direction: "out" | "in";
  kind: OutKind | InKind;
  templateName?: string | null;
  notificationSentAt?: string | null;
  idempotencyKey: string;
  wamid?: string | null;
  contextWamid?: string | null;
  status: OutStatus | InStatus;
};

export type LedgerPatch = {
  status?: OutStatus | InStatus;
  wamid?: string | null;
  errorCode?: number | null;
  errorTitle?: string | null;
  statusAt?: string | null;
};

export type WritebackStatus = "pending" | "succeeded" | "failed" | "unconfirmed";

export type WritebackInsert = {
  orgId: string;
  assignmentId: string;
  inboundMessageId: string | null;
  action: "accept" | "decline";
  reason: string | null;
};

export type WritebackPatch = {
  status: Exclude<WritebackStatus, "pending">;
  httpStatus: number | null;
  errorTitle: string | null;
  confirmedAt: string | null;
};

/** Where a decline is waiting for its reason: the tap and the assignment. */
export type PendingDecline = { tap: LedgerRow; assignment: AssignmentRow };

/**
 * The notify tables (461), behind one interface so the logic is tested
 * with an in-memory fake and a schema rename only touches supabase-store.ts.
 */
export interface NotifyStore {
  missioOrgId(): Promise<string | null>;
  /** Upsert on plan_person_id. Clears removed_from_pco_at. Returns the stored rows. */
  upsertAssignments(orgId: string, rows: readonly AssignmentInput[], at: string): Promise<AssignmentRow[]>;
  /** Soft-remove rows on these plans whose plan_person_id wasn't seen. Returns how many. */
  markRemoved(orgId: string, planId: string, seenPlanPersonIds: readonly string[], at: string): Promise<number>;
  getAssignment(id: string): Promise<AssignmentRow | null>;
  /**
   * Mirror PCO's row. With ownWriteback, the status is one our own POST just
   * confirmed: changed_at and source='writeback' are set explicitly. Without
   * it, 461's trigger stamps any status change as 'sync'.
   */
  updateAssignmentFromPco(
    id: string,
    patch: { pcoStatus: PcoStatus; declineReason: string | null; at: string; ownWriteback?: boolean }
  ): Promise<void>;
  /** Insert once on idempotency_key (and the one-request key). inserted=false on a duplicate. */
  insertLedger(input: LedgerInsert): Promise<{ inserted: boolean; row: LedgerRow | null }>;
  updateLedger(id: string, patch: LedgerPatch): Promise<void>;
  /** Is there already a ledger row with this idempotency key? */
  ledgerKeyExists(key: string): Promise<boolean>;
  /** The outbound request row Meta knows by this wamid. */
  requestByWamid(wamid: string): Promise<LedgerRow | null>;
  /** received → processed, only if still received. True for the one caller that wins. */
  claimTap(id: string): Promise<boolean>;
  /** The newest decline tap on this thread still waiting for a reason, at or after `since`. */
  pendingDeclineForThread(threadId: string, since: string): Promise<PendingDecline | null>;
  /** Decline taps still waiting for a reason that were received before `before`. */
  expiredDeclines(orgId: string, before: string): Promise<PendingDecline[]>;
  /** Open decline taps (still received) on this assignment → ignored. A later Accept wins. Returns how many. */
  supersedeDeclines(assignmentId: string): Promise<number>;
  /** An accept tap (received or processed) on this assignment, other than `exceptId`, created at or after `since`. */
  acceptTapSince(assignmentId: string, since: string, exceptId: string): Promise<boolean>;
  /** A decline tap (received or processed) on this assignment created strictly after `after`. */
  declineTapAfter(assignmentId: string, after: string): Promise<boolean>;
  /** The newest Accept/Decline tap on this assignment before `tap` (any status), or null. */
  latestTapBefore(assignmentId: string, tap: { id: string; createdAt: string }): Promise<LedgerRow | null>;
  /** Accept taps in the org created at or after `since` (processed, or still received after a crash), newest first (one page). */
  acceptTapsSince(orgId: string, since: string): Promise<LedgerRow[]>;
  /** Writebacks for one tap, oldest first. */
  writebacksForTap(tapId: string): Promise<{ id: string; action: "accept" | "decline"; status: WritebackStatus }[]>;
  /** Null when another writeback is pending for the assignment or this tap already has one. */
  insertWriteback(input: WritebackInsert): Promise<{ id: string } | null>;
  finishWriteback(id: string, patch: WritebackPatch): Promise<void>;
  /** Mark this org's writebacks still pending since before `before` as failed. Returns the swept rows. */
  failStaleWritebacks(orgId: string, before: string): Promise<SweptWriteback[]>;
  /** One inbound tap by id, or null. */
  getTap(id: string): Promise<LedgerRow | null>;
  /** PCO webhook delivery ids, once each. inserted=false on a redelivery. */
  insertReceipt(input: { orgId: string; deliveryId: string; eventName: string; planId: string | null }): Promise<{ inserted: boolean; id: number | null }>;
  finishReceipt(id: number, outcome: "reconciled" | "ignored" | "failed", at: string): Promise<void>;
}
