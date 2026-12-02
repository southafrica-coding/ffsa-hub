import type { FeedbackRow, InviteRow, NewInvite, OpenLinkFeedbackRow, ReminderRow, SundayFeedbackStore } from "../store";
import { inviteTeamName, teamNameMeetsDbCheck } from "../team-name";

/**
 * In-memory SundayFeedbackStore for tests. Applies the same conditional
 * updates as the Supabase store and 472's CHECKs that matter here (status
 * shape, token hash shape, one feedback row per invite, the team_answers
 * size cap as Postgres measures it), so a test can't pass with a row the
 * database would refuse.
 */
export type MemoryStore = SundayFeedbackStore & {
  invites: InviteRow[];
  feedback: FeedbackRow[];
  /** Open-link notes (migration 475). */
  openLink: OpenLinkFeedbackRow[];
  /** Reminder rows (migration 477). */
  reminders: ReminderRow[];
  /** Every call, in order, by method name. */
  calls: string[];
  failNextFeedbackInsert: boolean;
  /** Force the next insert to fail like Postgres would (e.g. a CHECK). */
  nextInsertError: { code: string; constraint: string | null } | null;
};

let seq = 0;
const nextId = (prefix: string) => `${prefix}-${String(++seq).padStart(4, "0")}`;

function pgJsonbBytes(value: Record<string, unknown>): number {
  const entries = Object.entries(value);
  if (entries.length === 0) return 2;
  return Buffer.byteLength(`{${entries.map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(", ")}}`, "utf8");
}

function assertShape(row: InviteRow) {
  const ok =
    (row.status === "pending" && !row.sent_at && !row.reminded_at && !row.submitted_at) ||
    (row.status === "sent" && row.sent_at && !row.reminded_at && !row.submitted_at) ||
    (row.status === "reminded" && row.sent_at && row.reminded_at && !row.submitted_at) ||
    (row.status === "submitted" && row.submitted_at) ||
    (row.status === "expired" && !row.submitted_at && row.expires_at) ||
    (row.status === "cancelled" && !row.submitted_at);
  if (!ok) throw new Error(`status shape check failed for ${row.status}`);
  if (row.token_hash && !/^[0-9a-f]{64}$/.test(row.token_hash)) throw new Error("token_hash check failed");
  if (row.token_hash && !row.expires_at) throw new Error("token expiry check failed");
}

export function memoryStore(options: { orgId?: string | null } = {}): MemoryStore {
  const orgId = options.orgId === undefined ? "org-missio" : options.orgId;
  const store: MemoryStore = {
    invites: [],
    feedback: [],
    openLink: [],
    reminders: [],
    calls: [],
    failNextFeedbackInsert: false,
    nextInsertError: null,

    async missioOrgId() {
      store.calls.push("missioOrgId");
      return orgId;
    },

    async ensureInvites(rows: readonly NewInvite[]) {
      store.calls.push("ensureInvites");
      // 472's column CHECKs (digits ids, lengths): one bad row fails the whole upsert, as in Postgres.
      const digits = (v: string) => /^[0-9]{1,20}$/.test(v);
      for (const r of rows) {
        if (!digits(r.pcoPlanId) || !digits(r.pcoTeamId) || !digits(r.pcoPersonId)) {
          throw new Error("23514 missio_sunday_feedback_invites_pco_*_id_digits");
        }
        const len = (v: string) => [...v].length;
        if ((r.position != null && (len(r.position) < 1 || len(r.position) > 200)) || (r.hubTeamId != null && len(r.hubTeamId) > 80)) {
          throw new Error("23514 missio_sunday_feedback_invites length");
        }
      }
      const teamNames = rows.map((r) => inviteTeamName(r.teamName, r.pcoTeamId));
      for (const name of teamNames) {
        // NOT NULL + 472's team_name CHECK (d4da6f84): equals btrim(WS), 1–120 chars, a non-WS character.
        if (!teamNameMeetsDbCheck(name)) throw new Error("23514 missio_sunday_feedback_invites_team_name_len");
      }
      const now = new Date().toISOString();
      for (const r of rows) {
        const exists = store.invites.some(
          (i) => i.org_id === r.orgId && i.pco_plan_id === r.pcoPlanId && i.pco_team_id === r.pcoTeamId && i.pco_person_id === r.pcoPersonId
        );
        if (exists) continue;
        store.invites.push({
          id: nextId("inv"),
          org_id: r.orgId,
          service_date: r.serviceDate,
          pco_plan_id: r.pcoPlanId,
          pco_team_id: r.pcoTeamId,
          pco_person_id: r.pcoPersonId,
          hub_team_id: r.hubTeamId,
          team_name: inviteTeamName(r.teamName, r.pcoTeamId),
          position: r.position,
          channel: "whatsapp",
          status: "pending",
          token_hash: null,
          expires_at: null,
          sent_at: null,
          reminded_at: null,
          submitted_at: null,
          created_at: now,
          updated_at: now,
        });
      }
    },

    async listInvites(org, serviceDate) {
      store.calls.push("listInvites");
      return structuredClone(store.invites.filter((i) => i.org_id === org && i.service_date === serviceDate));
    },

    async findInviteByTokenHash(hash) {
      store.calls.push("findInviteByTokenHash");
      const found = store.invites.find((i) => i.token_hash === hash);
      return found ? structuredClone(found) : null;
    },

    async claimSend(id, input) {
      store.calls.push("claimSend");
      const row = store.invites.find((i) => i.id === id && i.status === "pending");
      if (!row) return false;
      Object.assign(row, { status: "sent", sent_at: input.at, token_hash: input.tokenHash, expires_at: input.expiresAt });
      assertShape(row);
      return true;
    },

    async revertSend(id, input) {
      store.calls.push("revertSend");
      const row = store.invites.find((i) => i.id === id && i.status === "sent" && i.token_hash === input.tokenHash);
      if (!row) return;
      Object.assign(row, { status: "pending", sent_at: null, token_hash: null, expires_at: null });
      assertShape(row);
    },

    async claimRemind(id, input) {
      store.calls.push("claimRemind");
      const row = store.invites.find((i) => i.id === id && i.status === "sent" && i.token_hash === input.oldHash);
      if (!row) return false;
      Object.assign(row, { status: "reminded", reminded_at: input.at, token_hash: input.tokenHash, expires_at: input.expiresAt });
      assertShape(row);
      return true;
    },

    async revertRemind(id, input) {
      store.calls.push("revertRemind");
      const row = store.invites.find((i) => i.id === id && i.status === "reminded" && i.token_hash === input.tokenHash);
      if (!row) return;
      Object.assign(row, { status: "sent", reminded_at: null, token_hash: input.oldHash, expires_at: input.oldExpiresAt });
      assertShape(row);
    },

    async cancel(id) {
      store.calls.push("cancel");
      const row = store.invites.find((i) => i.id === id && ["pending", "sent", "reminded"].includes(i.status));
      if (!row) return false;
      Object.assign(row, { status: "cancelled", token_hash: null });
      assertShape(row);
      return true;
    },

    async expireStale(org, nowIso) {
      store.calls.push("expireStale");
      let n = 0;
      for (const row of store.invites) {
        if (row.org_id !== org || !["sent", "reminded"].includes(row.status)) continue;
        if (row.expires_at && Date.parse(row.expires_at) <= Date.parse(nowIso)) {
          row.status = "expired";
          assertShape(row);
          n += 1;
        }
      }
      return n;
    },

    async claimSubmit(id, input) {
      store.calls.push("claimSubmit");
      const row = store.invites.find(
        (i) =>
          i.id === id &&
          (i.status === "sent" || i.status === "reminded") &&
          i.token_hash === input.tokenHash &&
          i.expires_at !== null &&
          Date.parse(i.expires_at) > Date.parse(input.at)
      );
      if (!row) return null;
      const previous = row.reminded_at ? "reminded" : "sent";
      Object.assign(row, { status: "submitted", submitted_at: input.at });
      assertShape(row);
      return previous;
    },

    async revertSubmit(id, input) {
      store.calls.push("revertSubmit");
      const row = store.invites.find((i) => i.id === id && i.status === "submitted" && i.submitted_at === input.at);
      if (!row) return;
      Object.assign(row, { status: input.previous, submitted_at: null });
      assertShape(row);
    },

    async insertFeedback(input) {
      store.calls.push("insertFeedback");
      if (store.nextInsertError) {
        const error = store.nextInsertError;
        store.nextInsertError = null;
        return { ok: false, ...error };
      }
      if (store.failNextFeedbackInsert) {
        store.failNextFeedbackInsert = false;
        return { ok: false, code: "XX000", constraint: null };
      }
      if (store.feedback.some((f) => f.invite_id === input.invite.id)) return { ok: false, code: "23505", constraint: "missio_sunday_feedback_invite_id_key" };
      if (pgJsonbBytes(input.teamAnswers) > 16384) {
        return { ok: false, code: "23514", constraint: "missio_sunday_feedback_team_answers_size" };
      }
      if (input.celebrateFollowup && [...input.celebrateFollowup].length > 2000) {
        return { ok: false, code: "23514", constraint: "missio_sunday_feedback_celebrate_followup_len" };
      }
      const inv = input.invite;
      store.feedback.push({
        id: nextId("fb"),
        org_id: inv.org_id,
        invite_id: inv.id,
        service_date: inv.service_date,
        pco_plan_id: inv.pco_plan_id,
        pco_team_id: inv.pco_team_id,
        pco_person_id: inv.pco_person_id,
        hub_team_id: inv.hub_team_id,
        position: inv.position,
        rating: input.rating,
        went_well: input.wentWell,
        improve: input.improve,
        issues: input.issues,
        celebrate_followup: input.celebrateFollowup,
        team_answers: input.teamAnswers,
        submitted_at: input.submittedAt,
        created_at: input.submittedAt,
        updated_at: input.submittedAt,
      });
      return { ok: true };
    },

    async listFeedback(org, serviceDate) {
      store.calls.push("listFeedback");
      return structuredClone(store.feedback.filter((f) => f.org_id === org && f.service_date === serviceDate));
    },

    async listInvitesRange(org, from, to) {
      store.calls.push("listInvitesRange");
      return structuredClone(store.invites.filter((i) => i.org_id === org && i.service_date >= from && i.service_date <= to));
    },

    async listFeedbackRange(org, from, to) {
      store.calls.push("listFeedbackRange");
      return structuredClone(store.feedback.filter((f) => f.org_id === org && f.invite_id && f.service_date >= from && f.service_date <= to));
    },

    async listReminders(org, from, to) {
      store.calls.push("listReminders");
      return structuredClone(store.reminders.filter((r) => r.org_id === org && r.service_date >= from && r.service_date <= to));
    },

    async insertReminder(row) {
      store.calls.push("insertReminder");
      const created: ReminderRow = {
        id: nextId("rem"),
        org_id: row.orgId,
        service_date: row.serviceDate,
        team_kind: row.teamKind,
        reminded_at: row.at,
        channels: [],
      };
      store.reminders.push(created);
      return structuredClone(created);
    },

    async setReminderChannels(id, channels) {
      store.calls.push("setReminderChannels");
      const row = store.reminders.find((r) => r.id === id);
      if (row) row.channels = [...channels];
    },

    async deleteReminder(id) {
      store.calls.push("deleteReminder");
      store.reminders = store.reminders.filter((r) => r.id !== id);
    },

    async listOpenLinkFeedback(org, from, to) {
      store.calls.push("listOpenLinkFeedback");
      return structuredClone(store.openLink.filter((f) => f.org_id === org && f.service_date >= from && f.service_date <= to));
    },
  };
  return store;
}
