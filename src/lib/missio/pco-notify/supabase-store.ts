// ────────────────────────────────────────────────────────────
// Missio PCO → WhatsApp scheduling request — the store on Supabase
// ────────────────────────────────────────────────────────────
// Server only, service role (the 461 tables are written by service_role
// only). Assignments are soft-removed (removed_from_pco_at), never deleted:
// the ledger and writeback FKs are RESTRICT.

import { MISSIO_SLUG } from "@/lib/missio/access";
import type {
  AssignmentInput,
  AssignmentRow,
  LedgerRow,
  NotifyStore,
  PcoStatus,
  PendingDecline,
  WritebackStatus,
} from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

const ASSIGNMENTS = "missio_pco_assignments";
const LEDGER = "missio_pco_wa_messages";
const RECEIPTS = "missio_pco_webhook_receipts";
const WRITEBACKS = "missio_pco_writebacks";

/** Oldest-first page of expired declines handled per cycle. */
const EXPIRED_PAGE = 50;

const isDuplicate = (error: { code?: string } | null | undefined) => error?.code === "23505";

function check<T>(result: { data: T; error: { code?: string } | null }, what: string): T {
  if (result.error) throw new Error(`[missio-pco-notify] ${what} failed: ${result.error.code ?? "db error"}`);
  return result.data;
}

type AssignmentDb = {
  id: string;
  org_id: string;
  service_type_id: string;
  plan_id: string;
  plan_person_id: string;
  pco_person_id: string;
  pco_team_id: string | null;
  pco_team_name: string | null;
  position_name: string | null;
  plan_starts_at: string | null;
  pco_status: PcoStatus;
  prepare_notification: boolean;
  notification_sent_at: string | null;
  decline_reason: string | null;
  reschedule_declines: string | null;
  can_accept_partial: boolean;
  removed_from_pco_at: string | null;
  pco_status_changed_at: string | null;
  pco_status_change_source: "writeback" | "sync" | null;
};

type LedgerDb = {
  id: string;
  org_id: string;
  assignment_id: string;
  thread_id: string | null;
  direction: "out" | "in";
  kind: LedgerRow["kind"];
  template_name: string | null;
  notification_sent_at: string | null;
  idempotency_key: string;
  wamid: string | null;
  context_wamid: string | null;
  status: LedgerRow["status"];
  created_at: string;
};

const ASSIGNMENT_COLUMNS =
  "id, org_id, service_type_id, plan_id, plan_person_id, pco_person_id, pco_team_id, pco_team_name, position_name, plan_starts_at, pco_status, prepare_notification, notification_sent_at, decline_reason, reschedule_declines, can_accept_partial, removed_from_pco_at, pco_status_changed_at, pco_status_change_source";
const LEDGER_COLUMNS =
  "id, org_id, assignment_id, thread_id, direction, kind, template_name, notification_sent_at, idempotency_key, wamid, context_wamid, status, created_at";

export function assignmentFromDb(r: AssignmentDb): AssignmentRow {
  return {
    id: r.id,
    orgId: r.org_id,
    serviceTypeId: r.service_type_id,
    planId: r.plan_id,
    planPersonId: r.plan_person_id,
    pcoPersonId: r.pco_person_id,
    pcoTeamId: r.pco_team_id,
    pcoTeamName: r.pco_team_name,
    positionName: r.position_name,
    planStartsAt: r.plan_starts_at,
    pcoStatus: r.pco_status,
    prepareNotification: r.prepare_notification,
    notificationSentAt: r.notification_sent_at,
    declineReason: r.decline_reason,
    rescheduleDeclines: r.reschedule_declines,
    canAcceptPartial: r.can_accept_partial,
    removedFromPcoAt: r.removed_from_pco_at,
    pcoStatusChangedAt: r.pco_status_changed_at,
    pcoStatusChangeSource: r.pco_status_change_source,
  };
}

function ledgerFromDb(r: LedgerDb): LedgerRow {
  return {
    id: r.id,
    orgId: r.org_id,
    assignmentId: r.assignment_id,
    threadId: r.thread_id,
    direction: r.direction,
    kind: r.kind,
    templateName: r.template_name,
    notificationSentAt: r.notification_sent_at,
    idempotencyKey: r.idempotency_key,
    wamid: r.wamid,
    contextWamid: r.context_wamid,
    status: r.status,
    createdAt: r.created_at,
  };
}

function assignmentToDb(orgId: string, a: AssignmentInput, at: string) {
  return {
    org_id: orgId,
    service_type_id: a.serviceTypeId,
    plan_id: a.planId,
    plan_person_id: a.planPersonId,
    pco_person_id: a.pcoPersonId,
    pco_team_id: a.pcoTeamId,
    pco_team_name: a.pcoTeamName,
    position_name: a.positionName,
    plan_starts_at: a.planStartsAt,
    pco_status: a.pcoStatus,
    prepare_notification: a.prepareNotification,
    notification_sent_at: a.notificationSentAt,
    decline_reason: a.declineReason,
    reschedule_declines: a.rescheduleDeclines,
    can_accept_partial: a.canAcceptPartial,
    updated_from_pco_at: at,
    // Seen on the plan again: no longer removed.
    removed_from_pco_at: null,
  };
}

export function supabaseNotifyStore(admin: Client): NotifyStore {
  let orgId: string | null | undefined;

  async function pending(tapRows: LedgerDb[]): Promise<PendingDecline[]> {
    if (tapRows.length === 0) return [];
    const ids = [...new Set(tapRows.map((t) => t.assignment_id))];
    const rows = check(await admin.from(ASSIGNMENTS).select(ASSIGNMENT_COLUMNS).in("id", ids), "assignment read") as AssignmentDb[];
    const byId = new Map(rows.map((r) => [r.id, assignmentFromDb(r)]));
    return tapRows.flatMap((t) => {
      const assignment = byId.get(t.assignment_id);
      return assignment ? [{ tap: ledgerFromDb(t), assignment }] : [];
    });
  }

  return {
    async missioOrgId() {
      if (orgId !== undefined) return orgId;
      const row = check(await admin.from("organisations").select("id").eq("slug", MISSIO_SLUG).maybeSingle(), "org lookup") as {
        id?: string;
      } | null;
      orgId = row?.id ?? null;
      return orgId;
    },

    async upsertAssignments(org, rows, at) {
      if (rows.length === 0) return [];
      const data = check(
        await admin
          .from(ASSIGNMENTS)
          .upsert(rows.map((r) => assignmentToDb(org, r, at)), { onConflict: "plan_person_id" })
          .select(ASSIGNMENT_COLUMNS),
        "assignment upsert"
      ) as AssignmentDb[];
      return data.map(assignmentFromDb);
    },

    async markRemoved(org, planId, seen, at) {
      let query = admin
        .from(ASSIGNMENTS)
        .update({ removed_from_pco_at: at })
        .eq("org_id", org)
        .eq("plan_id", planId)
        .is("removed_from_pco_at", null);
      // Ids are digits only (461 CHECK), so the list needs no quoting.
      const ids = seen.filter((id) => /^\d{1,20}$/.test(id));
      if (ids.length > 0) query = query.not("plan_person_id", "in", `(${ids.join(",")})`);
      const data = check(await query.select("id"), "assignment soft-remove") as { id: string }[];
      return data.length;
    },

    async getAssignment(id) {
      const row = check(await admin.from(ASSIGNMENTS).select(ASSIGNMENT_COLUMNS).eq("id", id).maybeSingle(), "assignment read") as AssignmentDb | null;
      return row ? assignmentFromDb(row) : null;
    },

    async updateAssignmentFromPco(id, patch) {
      check(
        await admin
          .from(ASSIGNMENTS)
          .update({
            pco_status: patch.pcoStatus,
            decline_reason: patch.declineReason,
            updated_from_pco_at: patch.at,
            // 461's trigger keeps these only when changed_at is set explicitly;
            // otherwise a status change is stamped now() + 'sync'.
            ...(patch.ownWriteback ? { pco_status_changed_at: patch.at, pco_status_change_source: "writeback" } : {}),
          })
          .eq("id", id),
        "assignment update"
      );
    },

    async insertLedger(input) {
      const result = await admin
        .from(LEDGER)
        .insert({
          org_id: input.orgId,
          assignment_id: input.assignmentId,
          thread_id: input.threadId,
          direction: input.direction,
          kind: input.kind,
          template_name: input.templateName ?? null,
          notification_sent_at: input.notificationSentAt ?? null,
          idempotency_key: input.idempotencyKey,
          wamid: input.wamid ?? null,
          context_wamid: input.contextWamid ?? null,
          status: input.status,
        })
        .select(LEDGER_COLUMNS)
        .single();
      if (isDuplicate(result.error)) return { inserted: false, row: null };
      return { inserted: true, row: ledgerFromDb(check(result, "ledger insert") as LedgerDb) };
    },

    async updateLedger(id, patch) {
      const row: Record<string, unknown> = {};
      if (patch.status !== undefined) row.status = patch.status;
      if (patch.wamid !== undefined) row.wamid = patch.wamid;
      if (patch.errorCode !== undefined) row.error_code = patch.errorCode;
      if (patch.errorTitle !== undefined) row.error_title = patch.errorTitle;
      if (patch.statusAt !== undefined) row.status_at = patch.statusAt;
      check(await admin.from(LEDGER).update(row).eq("id", id), "ledger update");
    },

    async ledgerKeyExists(key) {
      const row = check(await admin.from(LEDGER).select("id").eq("idempotency_key", key).maybeSingle(), "ledger read");
      return Boolean(row);
    },

    async requestByWamid(wamid) {
      const row = check(
        await admin.from(LEDGER).select(LEDGER_COLUMNS).eq("wamid", wamid).eq("direction", "out").eq("kind", "request").maybeSingle(),
        "ledger read"
      ) as LedgerDb | null;
      return row ? ledgerFromDb(row) : null;
    },

    async claimTap(id) {
      const data = check(
        await admin.from(LEDGER).update({ status: "processed" }).eq("id", id).eq("direction", "in").eq("status", "received").select("id"),
        "tap claim"
      ) as { id: string }[];
      return data.length === 1;
    },

    async pendingDeclineForThread(threadId, since) {
      const rows = check(
        await admin
          .from(LEDGER)
          .select(LEDGER_COLUMNS)
          .eq("thread_id", threadId)
          .eq("direction", "in")
          .eq("kind", "decline")
          .eq("status", "received")
          .gte("created_at", since)
          .order("created_at", { ascending: false })
          .limit(1),
        "pending decline read"
      ) as LedgerDb[];
      return (await pending(rows))[0] ?? null;
    },

    async expiredDeclines(org, before) {
      const rows = check(
        await admin
          .from(LEDGER)
          .select(LEDGER_COLUMNS)
          .eq("org_id", org)
          .eq("direction", "in")
          .eq("kind", "decline")
          .eq("status", "received")
          .lt("created_at", before)
          .order("created_at", { ascending: true })
          .limit(EXPIRED_PAGE),
        "expired decline read"
      ) as LedgerDb[];
      return pending(rows);
    },

    async supersedeDeclines(assignmentId) {
      const data = check(
        await admin
          .from(LEDGER)
          .update({ status: "ignored" })
          .eq("assignment_id", assignmentId)
          .eq("direction", "in")
          .eq("kind", "decline")
          .eq("status", "received")
          .select("id"),
        "decline supersede"
      ) as { id: string }[];
      return data.length;
    },

    async acceptTapSince(assignmentId, since, exceptId) {
      const rows = check(
        await admin
          .from(LEDGER)
          .select("id")
          .eq("assignment_id", assignmentId)
          .eq("direction", "in")
          .eq("kind", "accept")
          .in("status", ["received", "processed"])
          .neq("id", exceptId)
          .gte("created_at", since)
          .limit(1),
        "accept tap read"
      ) as { id: string }[];
      return rows.length > 0;
    },

    async declineTapAfter(assignmentId, after) {
      const rows = check(
        await admin
          .from(LEDGER)
          .select("id")
          .eq("assignment_id", assignmentId)
          .eq("direction", "in")
          .eq("kind", "decline")
          .in("status", ["received", "processed"])
          .gt("created_at", after)
          .limit(1),
        "decline tap read"
      ) as { id: string }[];
      return rows.length > 0;
    },

    async latestTapBefore(assignmentId, tap) {
      // Ordered by created_at only. Two taps from one person on one assignment
      // in the same microsecond can't really happen (each is its own WhatsApp
      // message), so there's no id tiebreak; a tie would pick either.
      const rows = check(
        await admin
          .from(LEDGER)
          .select(LEDGER_COLUMNS)
          .eq("assignment_id", assignmentId)
          .eq("direction", "in")
          .in("kind", ["accept", "decline"])
          .neq("id", tap.id)
          .lte("created_at", tap.createdAt)
          .order("created_at", { ascending: false })
          .limit(1),
        "prior tap read"
      ) as LedgerDb[];
      return rows[0] ? ledgerFromDb(rows[0]) : null;
    },

    async acceptTapsSince(org, since) {
      const rows = check(
        await admin
          .from(LEDGER)
          .select(LEDGER_COLUMNS)
          .eq("org_id", org)
          .eq("direction", "in")
          .eq("kind", "accept")
          .in("status", ["received", "processed"])
          .gte("created_at", since)
          .order("created_at", { ascending: false })
          .limit(EXPIRED_PAGE),
        "accept taps read"
      ) as LedgerDb[];
      return rows.map(ledgerFromDb);
    },

    async writebacksForTap(tapId) {
      return check(
        await admin
          .from(WRITEBACKS)
          .select("id, action, status")
          .eq("inbound_message_id", tapId)
          .order("requested_at", { ascending: true }),
        "writebacks read"
      ) as { id: string; action: "accept" | "decline"; status: WritebackStatus }[];
    },

    async insertWriteback(input) {
      const result = await admin
        .from(WRITEBACKS)
        .insert({
          org_id: input.orgId,
          assignment_id: input.assignmentId,
          inbound_message_id: input.inboundMessageId,
          action: input.action,
          reason: input.action === "decline" ? input.reason : null,
          status: "pending",
        })
        .select("id")
        .single();
      if (isDuplicate(result.error)) return null;
      return check(result, "writeback insert") as { id: string };
    },

    async failStaleWritebacks(org, before) {
      const data = check(
        await admin
          .from(WRITEBACKS)
          .update({ status: "failed", error_title: "stale pending: swept by the notify cycle" })
          .eq("org_id", org)
          .eq("status", "pending")
          .lt("requested_at", before)
          .select("id, assignment_id, inbound_message_id, action"),
        "stale writeback sweep"
      ) as { id: string; assignment_id: string; inbound_message_id: string | null; action: "accept" | "decline" }[];
      return data.map((w) => ({ id: w.id, assignmentId: w.assignment_id, tapId: w.inbound_message_id, action: w.action }));
    },

    async getTap(id) {
      const row = check(
        await admin.from(LEDGER).select(LEDGER_COLUMNS).eq("id", id).eq("direction", "in").maybeSingle(),
        "tap read"
      ) as LedgerDb | null;
      return row ? ledgerFromDb(row) : null;
    },

    async finishWriteback(id, patch) {
      check(
        await admin
          .from(WRITEBACKS)
          .update({
            status: patch.status,
            http_status: patch.httpStatus,
            error_title: patch.errorTitle ? patch.errorTitle.slice(0, 300) : null,
            confirmed_at: patch.status === "succeeded" ? patch.confirmedAt : null,
          })
          .eq("id", id)
          .eq("status", "pending"),
        "writeback update"
      );
    },

    async insertReceipt(input) {
      const result = await admin
        .from(RECEIPTS)
        .insert({ org_id: input.orgId, delivery_id: input.deliveryId, event_name: input.eventName, plan_id: input.planId })
        .select("id")
        .single();
      if (isDuplicate(result.error)) return { inserted: false, id: null };
      return { inserted: true, id: (check(result, "receipt insert") as { id: number }).id };
    },

    async finishReceipt(id, outcome, at) {
      check(await admin.from(RECEIPTS).update({ processed_at: at, outcome }).eq("id", id), "receipt update");
    },
  };
}
