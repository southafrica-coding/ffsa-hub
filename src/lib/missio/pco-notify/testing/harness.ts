// Test-only fakes for pco-notify: an in-memory 461 store, a fake PCO API
// and a fake Graph. Nothing here reaches the network.

import { PcoRateLimiter, type Clock } from "../../serve-join/pco-services";
import type { TemplateView } from "../../whatsapp/rules";
import type { ThreadRow } from "../../whatsapp/store";
import { memoryStore, type MemoryStore } from "../../whatsapp/testing/memory-store";
import type { NotifyDeps } from "../deps";
import { REQUEST_TEMPLATE } from "../templates";
import type { AssignmentRow, LedgerRow, NotifyStore, PendingDecline, SweptWriteback, WritebackStatus } from "../types";

export const ORG = "org-missio";
export const SERVICE_TYPE = "1846441";

let n = 0;
const id = (p: string) => `${p}-${(n += 1)}`;

export type WritebackRecord = {
  id: string;
  assignmentId: string;
  inboundMessageId: string | null;
  action: "accept" | "decline";
  reason: string | null;
  status: WritebackStatus;
  httpStatus: number | null;
  confirmedAt: string | null;
  /** Missing on hand-built records: treated as just requested. */
  requestedAt?: string;
};

export type MemoryNotifyStore = NotifyStore & {
  assignments: AssignmentRow[];
  ledger: (LedgerRow & { errorTitle?: string | null })[];
  writebacks: WritebackRecord[];
  receipts: { id: number; deliveryId: string; outcome: string | null }[];
};

export function memoryNotifyStore(clock: () => Date): MemoryNotifyStore {
  const assignments: AssignmentRow[] = [];
  const ledger: MemoryNotifyStore["ledger"] = [];
  const writebacks: WritebackRecord[] = [];
  const receipts: MemoryNotifyStore["receipts"] = [];
  const pendingOf = (taps: LedgerRow[]): PendingDecline[] =>
    taps.flatMap((tap) => {
      const assignment = assignments.find((a) => a.id === tap.assignmentId);
      return assignment ? [{ tap: { ...tap }, assignment: { ...assignment } }] : [];
    });

  return {
    assignments,
    ledger,
    writebacks,
    receipts,
    async missioOrgId() {
      return ORG;
    },
    async upsertAssignments(orgId, rows, at) {
      return rows.map((r) => {
        const existing = assignments.find((a) => a.planPersonId === r.planPersonId);
        if (existing) {
          // Mirrors 461's trigger: a status change from a sync is stamped 'sync'.
          const changed = existing.pcoStatus !== r.pcoStatus;
          Object.assign(existing, r, { removedFromPcoAt: null });
          if (changed) Object.assign(existing, { pcoStatusChangedAt: at, pcoStatusChangeSource: "sync" });
          return { ...existing };
        }
        const row: AssignmentRow = { ...r, id: id("asg"), orgId, removedFromPcoAt: null, pcoStatusChangedAt: null, pcoStatusChangeSource: null };
        assignments.push(row);
        return { ...row };
      });
    },
    async markRemoved(orgId, planId, seen, at) {
      let count = 0;
      for (const a of assignments) {
        if (a.orgId === orgId && a.planId === planId && !a.removedFromPcoAt && !seen.includes(a.planPersonId)) {
          a.removedFromPcoAt = at;
          count += 1;
        }
      }
      return count;
    },
    async getAssignment(assignmentId) {
      const a = assignments.find((x) => x.id === assignmentId);
      return a ? { ...a } : null;
    },
    async updateAssignmentFromPco(assignmentId, patch) {
      const a = assignments.find((x) => x.id === assignmentId);
      if (!a) return;
      const changed = a.pcoStatus !== patch.pcoStatus;
      Object.assign(a, { pcoStatus: patch.pcoStatus, declineReason: patch.declineReason });
      if (patch.ownWriteback) Object.assign(a, { pcoStatusChangedAt: patch.at, pcoStatusChangeSource: "writeback" });
      else if (changed) Object.assign(a, { pcoStatusChangedAt: patch.at, pcoStatusChangeSource: "sync" });
    },
    async insertLedger(input) {
      if (ledger.some((l) => l.idempotencyKey === input.idempotencyKey)) return { inserted: false, row: null };
      if (input.wamid && ledger.some((l) => l.wamid === input.wamid)) return { inserted: false, row: null };
      if (
        input.kind === "request" &&
        ledger.some((l) => l.kind === "request" && l.assignmentId === input.assignmentId && l.notificationSentAt === (input.notificationSentAt ?? null))
      ) {
        return { inserted: false, row: null };
      }
      const row: LedgerRow = {
        id: id("led"),
        orgId: input.orgId,
        assignmentId: input.assignmentId,
        threadId: input.threadId,
        direction: input.direction,
        kind: input.kind,
        templateName: input.templateName ?? null,
        notificationSentAt: input.notificationSentAt ?? null,
        idempotencyKey: input.idempotencyKey,
        wamid: input.wamid ?? null,
        contextWamid: input.contextWamid ?? null,
        status: input.status,
        createdAt: clock().toISOString(),
      };
      ledger.push(row);
      return { inserted: true, row: { ...row } };
    },
    async updateLedger(ledgerId, patch) {
      const l = ledger.find((x) => x.id === ledgerId);
      if (!l) return;
      if (patch.status !== undefined) l.status = patch.status;
      if (patch.wamid !== undefined) l.wamid = patch.wamid;
      if (patch.errorTitle !== undefined) l.errorTitle = patch.errorTitle;
    },
    async ledgerKeyExists(key) {
      return ledger.some((l) => l.idempotencyKey === key);
    },
    async requestByWamid(wamid) {
      const l = ledger.find((x) => x.wamid === wamid && x.direction === "out" && x.kind === "request");
      return l ? { ...l } : null;
    },
    async claimTap(tapId) {
      const l = ledger.find((x) => x.id === tapId && x.direction === "in" && x.status === "received");
      if (!l) return false;
      l.status = "processed";
      return true;
    },
    async pendingDeclineForThread(threadId, since) {
      const taps = ledger
        .filter((l) => l.threadId === threadId && l.direction === "in" && l.kind === "decline" && l.status === "received" && l.createdAt >= since)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return pendingOf(taps.slice(0, 1))[0] ?? null;
    },
    async expiredDeclines(orgId, before) {
      return pendingOf(
        ledger.filter((l) => l.orgId === orgId && l.direction === "in" && l.kind === "decline" && l.status === "received" && l.createdAt < before)
      );
    },
    async supersedeDeclines(assignmentId) {
      let count = 0;
      for (const l of ledger) {
        if (l.assignmentId === assignmentId && l.direction === "in" && l.kind === "decline" && l.status === "received") {
          l.status = "ignored";
          count += 1;
        }
      }
      return count;
    },
    async acceptTapSince(assignmentId, since, exceptId) {
      return ledger.some(
        (l) =>
          l.assignmentId === assignmentId && l.direction === "in" && l.kind === "accept" && l.id !== exceptId &&
          (l.status === "received" || l.status === "processed") && l.createdAt >= since
      );
    },
    async declineTapAfter(assignmentId, after) {
      return ledger.some(
        (l) =>
          l.assignmentId === assignmentId && l.direction === "in" && l.kind === "decline" &&
          (l.status === "received" || l.status === "processed") && l.createdAt > after
      );
    },
    async latestTapBefore(assignmentId, tap) {
      // Insertion order breaks ties on the frozen test clock.
      const end = ledger.findIndex((l) => l.id === tap.id);
      const prior = (end < 0 ? ledger : ledger.slice(0, end)).filter(
        (l) => l.assignmentId === assignmentId && l.direction === "in" && (l.kind === "accept" || l.kind === "decline") && l.createdAt <= tap.createdAt
      );
      const last = prior.at(-1);
      return last ? { ...last } : null;
    },
    async acceptTapsSince(orgId, since) {
      return ledger
        .filter((l) => l.orgId === orgId && l.direction === "in" && l.kind === "accept" && (l.status === "received" || l.status === "processed") && l.createdAt >= since)
        .reverse()
        .map((l) => ({ ...l }));
    },
    async writebacksForTap(tapId) {
      return writebacks.filter((w) => w.inboundMessageId === tapId).map((w) => ({ id: w.id, action: w.action, status: w.status }));
    },
    async insertWriteback(input) {
      if (writebacks.some((w) => w.assignmentId === input.assignmentId && w.status === "pending")) return null;
      // Mirrors 461: one live (pending/succeeded) writeback per tap; a failed or unconfirmed one may be retried.
      if (input.inboundMessageId && writebacks.some((w) => w.inboundMessageId === input.inboundMessageId && (w.status === "pending" || w.status === "succeeded"))) return null;
      const w: WritebackRecord = { id: id("wb"), ...input, status: "pending", httpStatus: null, confirmedAt: null, requestedAt: clock().toISOString() };
      writebacks.push(w);
      return { id: w.id };
    },
    async failStaleWritebacks(orgId, before) {
      const swept: SweptWriteback[] = [];
      for (const w of writebacks) {
        const a = assignments.find((x) => x.id === w.assignmentId);
        if (w.status === "pending" && a?.orgId === orgId && w.requestedAt && w.requestedAt < before) {
          w.status = "failed";
          swept.push({ id: w.id, assignmentId: w.assignmentId, tapId: w.inboundMessageId, action: w.action });
        }
      }
      return swept;
    },
    async getTap(tapId) {
      const l = ledger.find((x) => x.id === tapId && x.direction === "in");
      return l ? { ...l } : null;
    },
    async finishWriteback(wbId, patch) {
      // Like prod: only a still-pending row is finished (a swept one stays failed).
      const w = writebacks.find((x) => x.id === wbId && x.status === "pending");
      if (w) Object.assign(w, { status: patch.status, httpStatus: patch.httpStatus, confirmedAt: patch.confirmedAt });
    },
    async insertReceipt(input) {
      if (receipts.some((r) => r.deliveryId === input.deliveryId)) return { inserted: false, id: null };
      const r = { id: receipts.length + 1, deliveryId: input.deliveryId, outcome: null as string | null };
      receipts.push(r);
      return { inserted: true, id: r.id };
    },
    async finishReceipt(receiptId, outcome) {
      const r = receipts.find((x) => x.id === receiptId);
      if (r) r.outcome = outcome;
    },
  };
}

/** A fake PCO: one plan, its team_members, People with phones, and the schedule POSTs. */
export type FakePlanPerson = {
  id: string;
  personId: string;
  status: "U" | "C" | "D";
  position?: string;
  prepare?: boolean;
  notificationSentAt?: string | null;
  canAcceptPartial?: boolean;
  phone?: string | null;
  firstName?: string;
};

export type FakePco = {
  planId: string;
  sortDate: string;
  members: FakePlanPerson[];
  calls: { method: string; url: string; body?: string }[];
  /** When true a POST answers 204 but the row doesn't change (→ unconfirmed). */
  postNoop: boolean;
  postStatus: number;
  fetchImpl: typeof fetch;
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/vnd.api+json" } });

export function fakePco(opts: { planId?: string; sortDate: string; members: FakePlanPerson[] }): FakePco {
  const pco: FakePco = {
    planId: opts.planId ?? "800000001",
    sortDate: opts.sortDate,
    members: opts.members,
    calls: [],
    postNoop: false,
    postStatus: 204,
    fetchImpl: (async () => json({})) as unknown as typeof fetch,
  };
  pco.fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    pco.calls.push({ method, url, body: typeof init?.body === "string" ? init.body : undefined });
    const u = new URL(url);
    if (u.hostname !== "api.planningcenteronline.com") throw new Error(`unexpected host ${u.hostname}`);
    if (method === "POST") {
      const m = u.pathname.match(/\/people\/(\d+)\/schedules\/(\d+)\/(accept|decline)$/);
      if (!m) return json({}, 404);
      if (pco.postStatus >= 300) return json({ errors: [{ title: "nope" }] }, pco.postStatus);
      const member = pco.members.find((x) => x.id === m[2] && x.personId === m[1]);
      if (!member) return json({}, 404);
      if (!pco.postNoop) member.status = m[3] === "accept" ? "C" : "D";
      return new Response(null, { status: 204 });
    }
    if (u.pathname.endsWith("/plans")) {
      return json({ data: [{ type: "Plan", id: pco.planId, attributes: { sort_date: pco.sortDate } }], meta: {} });
    }
    if (u.pathname.endsWith("/teams")) {
      return json({ data: [{ type: "Team", id: "900001", attributes: { name: "Ushers" } }], meta: {} });
    }
    if (u.pathname.endsWith(`/plans/${pco.planId}/team_members`)) {
      return json({
        data: pco.members.map((x) => ({
          type: "PlanPerson",
          id: x.id,
          attributes: {
            status: x.status,
            team_position_name: x.position ?? "Usher",
            prepare_notification: x.prepare ?? false,
            notification_sent_at: x.notificationSentAt ?? null,
            can_accept_partial: x.canAcceptPartial ?? false,
          },
          relationships: { person: { data: { type: "Person", id: x.personId } }, team: { data: { type: "Team", id: "900001" } } },
        })),
        meta: {},
      });
    }
    if (u.pathname.endsWith("/people/v2/people")) {
      const ids = (u.searchParams.get("where[id]") ?? "").split(",");
      const people = pco.members.filter((x) => ids.includes(x.personId));
      return json({
        data: people.map((x) => ({
          type: "Person",
          id: x.personId,
          attributes: { first_name: x.firstName ?? "Thandi" },
          relationships: { phone_numbers: { data: x.phone ? [{ type: "PhoneNumber", id: `ph${x.personId}` }] : [] } },
        })),
        included: people
          .filter((x) => x.phone)
          .map((x) => ({ type: "PhoneNumber", id: `ph${x.personId}`, attributes: { e164: x.phone, location: "Mobile", primary: true } })),
        meta: {},
      });
    }
    return json({}, 404);
  }) as unknown as typeof fetch;
  return pco;
}

/** A fake Graph /messages: answers a wamid per send and records the bodies. */
export function fakeGraph() {
  const sent: Record<string, unknown>[] = [];
  let fail = false;
  const fetcher = async (input: string, init?: RequestInit) => {
    if (!input.startsWith("https://graph.facebook.com/")) throw new Error("unexpected Graph host");
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    if (fail) return new Response(JSON.stringify({ error: { code: 131047, message: "Re-engagement message" } }), { status: 400 });
    sent.push(body);
    return new Response(JSON.stringify({ messages: [{ id: `wamid.OUT${sent.length}` }] }), { status: 200 });
  };
  return {
    sent,
    fetcher,
    failNext(on = true) {
      fail = on;
    },
  };
}

export const APPROVED: TemplateView = {
  name: REQUEST_TEMPLATE.name,
  language: REQUEST_TEMPLATE.language,
  category: "UTILITY",
  header: null,
  body: REQUEST_TEMPLATE.body,
  footer: null,
  variables: [1, 2, 3, 4].map((k) => ({ part: "body" as const, key: String(k) })),
  blockedReason: null,
};

export function addThread(wa: MemoryStore, e164: string, over: Partial<ThreadRow> = {}): ThreadRow {
  const now = new Date().toISOString();
  const row: ThreadRow = {
    id: id("thr"),
    org_id: ORG,
    contact_id: null,
    phone_e164: e164,
    wa_id: e164.replace("+", ""),
    profile_name: null,
    last_inbound_at: null,
    last_outbound_at: null,
    last_message_at: null,
    last_message_id: null,
    last_preview: null,
    last_direction: null,
    unread_count: 0,
    last_read_at: null,
    opted_out_at: null,
    opt_changed_at: null,
    created_at: now,
    updated_at: now,
    ...over,
  };
  wa.threads.push(row);
  return row;
}

export function harness(opts: { now: Date; pco: FakePco; enabled?: boolean }) {
  const state = { now: opts.now };
  const clock: Clock = { now: () => state.now.getTime(), sleep: async () => undefined };
  const store = memoryNotifyStore(() => state.now);
  const wa = memoryStore(ORG);
  const graph = fakeGraph();
  const deps: NotifyDeps = {
    enabled: opts.enabled ?? true,
    store,
    wa,
    config: { accessToken: "test-token", phoneNumberId: "100000000000001", wabaId: "200000000000001" },
    loadTemplates: async () => ({ ok: true, templates: [APPROVED] }),
    pcoAuth: "Basic dGVzdDp0ZXN0",
    pco: { fetchImpl: opts.pco.fetchImpl, clock, limiter: new PcoRateLimiter(clock, 1000, 1000) },
    fetcher: graph.fetcher,
    now: () => state.now,
  };
  return {
    state,
    store,
    wa,
    graph,
    deps,
    advance(ms: number) {
      state.now = new Date(state.now.getTime() + ms);
    },
  };
}
