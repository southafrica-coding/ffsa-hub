import "server-only";
import { inviteTeamName } from "./team-name";
import type {
  MissioSundayFeedbackInviteRow,
  MissioSundayFeedbackInviteStatus,
  MissioSundayFeedbackRow,
} from "@/lib/missio/db-types";


/**
 * Everything the Sunday feedback backend reads and writes (migration 472).
 * One interface, two implementations: supabaseSundayFeedbackStore (service
 * role only; both tables FORCE RLS, so the user client is never used) and
 * testing/memory-store.ts (tests).
 *
 * Every state change is a conditional UPDATE on the current status (and the
 * current token hash where it matters), so two overlapping cron runs or two
 * submits can't both win: whoever's UPDATE matches the row claims it.
 */

export const INVITES = "missio_sunday_feedback_invites";
export const FEEDBACK = "missio_sunday_feedback";

export type InviteRow = MissioSundayFeedbackInviteRow;
export type FeedbackRow = MissioSundayFeedbackRow;
export type InviteStatus = MissioSundayFeedbackInviteStatus;

export type NewInvite = {
  orgId: string;
  serviceDate: string;
  pcoPlanId: string;
  pcoTeamId: string;
  pcoPersonId: string;
  hubTeamId: string | null;
  /** Team name at send time; inviteTeamName(teamName, pcoTeamId) on insert, so 472's team_name CHECK holds. */
  teamName: string | null;
  position: string | null;
};

export type NewFeedback = {
  invite: InviteRow;
  rating: number;
  wentWell: string;
  improve: string;
  issues: string | null;
  celebrateFollowup: string | null;
  teamAnswers: Record<string, unknown>;
  submittedAt: string;
};

export interface SundayFeedbackStore {
  missioOrgId(): Promise<string | null>;
  /** Insert missing invites as `pending`. Existing (org, plan, team, person) rows are left alone. */
  ensureInvites(rows: readonly NewInvite[]): Promise<void>;
  listInvites(orgId: string, serviceDate: string): Promise<InviteRow[]>;
  findInviteByTokenHash(tokenHash: string): Promise<InviteRow | null>;
  /** pending → sent with a fresh token. False when someone else got there first. */
  claimSend(id: string, input: { tokenHash: string; expiresAt: string; at: string }): Promise<boolean>;
  /** Undo claimSend after a failed WhatsApp send: back to pending, token cleared. */
  revertSend(id: string, input: { tokenHash: string }): Promise<void>;
  /** sent → reminded, rotating the token (only if the token is still `oldHash`). */
  claimRemind(id: string, input: { oldHash: string; tokenHash: string; expiresAt: string; at: string }): Promise<boolean>;
  /** Undo claimRemind: back to sent with the old token and expiry. */
  revertRemind(id: string, input: { tokenHash: string; oldHash: string; oldExpiresAt: string }): Promise<void>;
  /** pending/sent/reminded → cancelled (e.g. they opted out of WhatsApp). */
  cancel(id: string): Promise<boolean>;
  /** sent/reminded whose expires_at has passed → expired. Returns how many. */
  expireStale(orgId: string, nowIso: string): Promise<number>;
  /**
   * sent/reminded → submitted, only while the token hash still matches and
   * expires_at is in the future. Returns the status it had, or null.
   */
  claimSubmit(id: string, input: { tokenHash: string; at: string }): Promise<"sent" | "reminded" | null>;
  /** Undo claimSubmit when the feedback row couldn't be written. */
  revertSubmit(id: string, input: { previous: "sent" | "reminded"; at: string }): Promise<void>;
  /** On a CHECK failure (23514) `constraint` names the CHECK, read from the error text; nothing else of it is kept. */
  insertFeedback(row: NewFeedback): Promise<{ ok: true } | { ok: false; code: string; constraint: string | null }>;
  listFeedback(orgId: string, serviceDate: string): Promise<FeedbackRow[]>;
}

export class SundayFeedbackNotInstalledError extends Error {
  constructor() {
    super("Migration 472 (Sunday feedback) isn't applied");
    this.name = "SundayFeedbackNotInstalledError";
  }
}

const MISSING = new Set(["42P01", "PGRST205"]);

type DbError = { code?: string; message?: string } | null | undefined;

function check<T>(result: { data: T; error: DbError }, what: string): T {
  if (result.error) {
    if (MISSING.has(String(result.error.code ?? ""))) throw new SundayFeedbackNotInstalledError();
    // Codes only: messages can quote row values.
    throw new Error(`[missio-sunday-feedback] ${what} failed: ${result.error.code ?? "db error"}`);
  }
  return result.data;
}

const INVITE_COLUMNS =
  "id, org_id, service_date, pco_plan_id, pco_team_id, pco_person_id, hub_team_id, team_name, position, channel, status, token_hash, expires_at, sent_at, reminded_at, submitted_at, created_at, updated_at";
const FEEDBACK_COLUMNS =
  "id, org_id, invite_id, service_date, pco_plan_id, pco_team_id, pco_person_id, hub_team_id, position, rating, went_well, improve, issues, celebrate_followup, team_answers, submitted_at, created_at, updated_at";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AdminClient = any;

/** The store on Supabase. Pass createAdminClient() (service role); nothing else. */
export function supabaseSundayFeedbackStore(admin: AdminClient): SundayFeedbackStore {
  let orgId: string | null | undefined;
  const claimed = (rows: unknown) => Array.isArray(rows) && rows.length > 0;

  return {
    async missioOrgId() {
      if (orgId !== undefined) return orgId;
      const row = check(await admin.from("organisations").select("id").eq("slug", "missio").maybeSingle(), "org lookup") as {
        id?: string;
      } | null;
      orgId = row?.id ?? null;
      return orgId;
    },

    async ensureInvites(rows) {
      if (rows.length === 0) return;
      check(
        await admin.from(INVITES).upsert(
          rows.map((r) => ({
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
          })),
          { onConflict: "org_id,pco_plan_id,pco_team_id,pco_person_id", ignoreDuplicates: true }
        ),
        "invite upsert"
      );
    },

    async listInvites(org, serviceDate) {
      return (check(
        await admin.from(INVITES).select(INVITE_COLUMNS).eq("org_id", org).eq("service_date", serviceDate),
        "invite list"
      ) ?? []) as InviteRow[];
    },

    async findInviteByTokenHash(tokenHash) {
      return check(
        await admin.from(INVITES).select(INVITE_COLUMNS).eq("token_hash", tokenHash).maybeSingle(),
        "invite lookup"
      ) as InviteRow | null;
    },

    async claimSend(id, input) {
      const rows = check(
        await admin
          .from(INVITES)
          .update({ status: "sent", sent_at: input.at, token_hash: input.tokenHash, expires_at: input.expiresAt })
          .eq("id", id)
          .eq("status", "pending")
          .select("id"),
        "send claim"
      );
      return claimed(rows);
    },

    async revertSend(id, input) {
      check(
        await admin
          .from(INVITES)
          .update({ status: "pending", sent_at: null, token_hash: null, expires_at: null })
          .eq("id", id)
          .eq("status", "sent")
          .eq("token_hash", input.tokenHash),
        "send revert"
      );
    },

    async claimRemind(id, input) {
      const rows = check(
        await admin
          .from(INVITES)
          .update({ status: "reminded", reminded_at: input.at, token_hash: input.tokenHash, expires_at: input.expiresAt })
          .eq("id", id)
          .eq("status", "sent")
          .eq("token_hash", input.oldHash)
          .select("id"),
        "remind claim"
      );
      return claimed(rows);
    },

    async revertRemind(id, input) {
      check(
        await admin
          .from(INVITES)
          .update({ status: "sent", reminded_at: null, token_hash: input.oldHash, expires_at: input.oldExpiresAt })
          .eq("id", id)
          .eq("status", "reminded")
          .eq("token_hash", input.tokenHash),
        "remind revert"
      );
    },

    async cancel(id) {
      const rows = check(
        await admin
          .from(INVITES)
          .update({ status: "cancelled", token_hash: null })
          .eq("id", id)
          .in("status", ["pending", "sent", "reminded"])
          .select("id"),
        "invite cancel"
      );
      return claimed(rows);
    },

    async expireStale(org, nowIso) {
      const rows = check(
        await admin
          .from(INVITES)
          .update({ status: "expired" })
          .eq("org_id", org)
          .in("status", ["sent", "reminded"])
          .lte("expires_at", nowIso)
          .select("id"),
        "invite expiry"
      );
      return Array.isArray(rows) ? rows.length : 0;
    },

    async claimSubmit(id, input) {
      const rows = check(
        await admin
          .from(INVITES)
          .update({ status: "submitted", submitted_at: input.at })
          .eq("id", id)
          .in("status", ["sent", "reminded"])
          .eq("token_hash", input.tokenHash)
          .gt("expires_at", input.at)
          .select("id, sent_at, reminded_at"),
        "submit claim"
      ) as Array<{ reminded_at?: string | null }> | null;
      if (!rows || rows.length === 0) return null;
      return rows[0]?.reminded_at ? "reminded" : "sent";
    },

    async revertSubmit(id, input) {
      check(
        await admin
          .from(INVITES)
          .update({ status: input.previous, submitted_at: null })
          .eq("id", id)
          .eq("status", "submitted")
          .eq("submitted_at", input.at),
        "submit revert"
      );
    },

    async insertFeedback(row) {
      const inv = row.invite;
      const result = await admin.from(FEEDBACK).insert({
        org_id: inv.org_id,
        invite_id: inv.id,
        service_date: inv.service_date,
        pco_plan_id: inv.pco_plan_id,
        pco_team_id: inv.pco_team_id,
        pco_person_id: inv.pco_person_id,
        hub_team_id: inv.hub_team_id,
        position: inv.position,
        rating: row.rating,
        went_well: row.wentWell,
        improve: row.improve,
        issues: row.issues,
        celebrate_followup: row.celebrateFollowup,
        team_answers: row.teamAnswers,
        submitted_at: row.submittedAt,
      });
      if (result.error) {
        const named = /constraint "([a-z0-9_]{1,63})"/.exec(String(result.error.message ?? ""));
        return { ok: false, code: String(result.error.code ?? "db error"), constraint: named?.[1] ?? null };
      }
      return { ok: true };
    },

    async listFeedback(org, serviceDate) {
      return (check(
        await admin.from(FEEDBACK).select(FEEDBACK_COLUMNS).eq("org_id", org).eq("service_date", serviceDate),
        "feedback list"
      ) ?? []) as FeedbackRow[];
    },
  };
}
