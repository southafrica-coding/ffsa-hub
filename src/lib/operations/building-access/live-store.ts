// OPS Building Access: the live store. Talks to the 486 tables through the
// caller's Supabase client (RLS applies). Never used on a Vercel preview
// (demoWithoutDbRead) and never instantiated when the tables are missing.
//
// r9 (Review S1): the alarm log, the Olarm call slot and the cached alarm
// state are server-only in the database (no EXECUTE / write for anon or
// authenticated). They go through `server`: a service-role client plus the
// actor id the route took from the session it verified (getAuthedUser).
// Never the caller's word for who they are.

import { isMissingRelation } from "./access";
import type { AccessStore, Actor, AlarmLogInput, NewMember, OlarmSlot, Signature, StoreResult, World } from "./store";
import type { AccessGroup, AccessMember, AlarmAreaState, AlarmLogEntry, FailedLockup, MemberStatus, RequestType, RevokeReason } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

type GRow = {
  id: string;
  name: string;
  kind: "core" | "sponsored";
  cap: number | null;
  seasonal: boolean;
  self_request_allowed: boolean;
  ministry_id: string | null;
};
type MRow = {
  id: string;
  group_id: string;
  user_id: string | null;
  request_type: RequestType;
  full_name: string;
  email: string | null;
  phone: string | null;
  sponsor_id: string | null;
  sponsor_name: string | null;
  reason: string | null;
  status: MemberStatus;
  season_end: string | null;
  requested_at: string;
  decided_at: string | null;
  decided_by_name: string | null;
  signed_at: string | null;
  signed_name: string | null;
  conditions_version: string | null;
  walkthrough_at: string | null;
  walkthrough_by_name: string | null;
  walkthrough_by: string | null;
  face_enrolled_at: string | null;
  face_enrolled_by_name: string | null;
  face_enrolled_by: string | null;
  revoked_at: string | null;
  revoked_reason: RevokeReason | null;
  reinstated_at?: string | null;
};
type LRow = {
  id: string;
  at: string;
  actor_name: string;
  command: AlarmLogEntry["command"];
  area: number;
  result: AlarmLogEntry["result"];
  detail: string | null;
  olarm_status?: number | null;
  state_after?: AlarmLogEntry["stateAfter"];
  mock: boolean;
};
type FRow = {
  id: string;
  occurred_on: string;
  member_id: string | null;
  person_name: string;
  note: string | null;
  missed: string[] | null;
  checklist_version: string;
  recorded_by_name: string;
  recorded_at: string;
};
type ARow = { area: number; label: string; state: AlarmAreaState["state"]; updated_at?: string | null };

const toGroup = (r: GRow): AccessGroup => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  cap: r.cap,
  seasonal: r.seasonal,
  selfRequestAllowed: !!r.self_request_allowed,
  ministryId: r.ministry_id,
});
/**
 * enrollers: who holds face_enrol, as far as this viewer may know (access
 * admins see everyone; anyone else sees only themselves). trustStoredActive:
 * for a non-admin viewer, a row the DB already settled as 'active' with a
 * self-done step was valid when it was written (the alarm check re-checks
 * live), so the screen shows it as the DB does instead of guessing.
 */
const toMember = (r: MRow, enrollers: ReadonlySet<string>, signoffs: ReadonlySet<string>, trustStoredActive: boolean): AccessMember => ({
  id: r.id,
  groupId: r.group_id,
  userId: r.user_id,
  requestType: r.request_type ?? "sponsored",
  personHoldsFaceEnrol: !!r.user_id && (enrollers.has(r.user_id) || (trustStoredActive && r.status === "active" && r.face_enrolled_by === r.user_id)),
  personHoldsWalkthroughSignoff:
    !!r.user_id && (signoffs.has(r.user_id) || (trustStoredActive && r.status === "active" && r.walkthrough_by === r.user_id)),
  fullName: r.full_name,
  email: r.email,
  phone: r.phone,
  sponsorId: r.sponsor_id,
  sponsorName: r.sponsor_name,
  reason: r.reason,
  status: r.status,
  seasonEnd: r.season_end,
  requestedAt: r.requested_at,
  decidedAt: r.decided_at,
  decidedByName: r.decided_by_name,
  signedAt: r.signed_at,
  signedName: r.signed_name,
  conditionsVersion: r.conditions_version,
  walkthroughAt: r.walkthrough_at,
  walkthroughByName: r.walkthrough_by_name,
  walkthroughById: r.walkthrough_by,
  faceEnrolledAt: r.face_enrolled_at,
  faceEnrolledByName: r.face_enrolled_by_name,
  faceEnrolledById: r.face_enrolled_by,
  revokedAt: r.revoked_at,
  revokedReason: r.revoked_reason,
  reinstatedAt: r.reinstated_at ?? null,
});

/** The server-only side: a service-role client (made lazily) and the verified actor. */
export type AlarmServer = { actorId: string; client: () => Client };

export class LiveStore implements AccessStore {
  readonly mode = "live" as const;
  private serverClient: Client | null = null;
  constructor(
    private client: Client,
    private server: AlarmServer | null = null
  ) {}

  /** The service-role client, or null (then every alarm write fails closed). */
  private admin(): Client | null {
    if (!this.server) return null;
    if (!this.serverClient) {
      try {
        this.serverClient = this.server.client();
      } catch {
        return null;
      }
    }
    return this.serverClient;
  }

  async load(): Promise<World | null> {
    const [groups, members, alarmLog, lockups, areas, enrollerIds, adminRes, signoffIds] = await Promise.all([
      this.client.from("ops_access_groups").select("*").order("sort_order").order("name"),
      this.client.from("ops_access_members").select("*").order("requested_at", { ascending: false }),
      this.client.from("ops_access_alarm_log").select("*").order("at", { ascending: false }).limit(100),
      this.client.from("ops_access_failed_lockups").select("*").order("occurred_on", { ascending: false }).limit(50),
      this.client.from("ops_access_alarm_state").select("*").order("area"),
      this.client.rpc("ops_access_face_enroller_ids"),
      this.client.rpc("is_ops_access_admin"),
      this.client.rpc("ops_access_walkthrough_signoff_ids"),
    ]);
    // Who holds face_enrol: lets a face enroller finish their own onboarding on screen.
    // The function returns everyone to an access admin, and only the caller to anyone else.
    const viewerIsAdmin = adminRes.data === true;
    // Same scoping for walkthrough sign-off holders (r6).
    const signoffs = new Set<string>(Array.isArray(signoffIds.data) ? (signoffIds.data as string[]) : []);
    const enrollers = new Set<string>(Array.isArray(enrollerIds.data) ? (enrollerIds.data as string[]) : []);
    if (isMissingRelation(groups.error) || isMissingRelation(members.error)) return null;
    if (groups.error || members.error) return null;
    // r8: the cached Olarm state per area (RLS: admins and alarm-allowed people).
    // Which areas show is decided by OLARM_AREAS in context.ts, not here.
    const areaRows = (areas.data ?? []) as ARow[];
    return {
      groups: ((groups.data ?? []) as GRow[]).map(toGroup),
      members: ((members.data ?? []) as MRow[]).map((r) => toMember(r, enrollers, signoffs, !viewerIsAdmin)),
      alarmLog: ((alarmLog.data ?? []) as LRow[]).map((r) => ({
        id: r.id,
        at: r.at,
        actorName: r.actor_name,
        command: r.command,
        area: r.area,
        result: r.result,
        detail: r.detail,
        olarmStatus: r.olarm_status ?? null,
        stateAfter: r.state_after ?? null,
        mock: r.mock,
      })),
      lockups: ((lockups.data ?? []) as FRow[]).map((r) => ({
        id: r.id,
        occurredOn: r.occurred_on,
        memberId: r.member_id,
        personName: r.person_name,
        note: r.note,
        missed: r.missed ?? [],
        checklistVersion: r.checklist_version,
        recordedByName: r.recorded_by_name,
        recordedAt: r.recorded_at,
      })),
      areas: areaRows.map((r) => ({ area: r.area, label: r.label, state: r.state, updatedAt: r.updated_at ?? null })),
    };
  }

  async insertMember(row: NewMember): Promise<StoreResult> {
    const { data, error } = await this.client
      .from("ops_access_members")
      .insert({
        group_id: row.groupId,
        user_id: row.userId,
        request_type: row.requestType,
        full_name: row.fullName,
        email: row.email,
        phone: row.phone,
        sponsor_id: row.sponsorId,
        sponsor_name: row.sponsorName,
        reason: row.reason,
        season_end: row.seasonEnd,
        status: row.status,
        decided_at: row.decidedAt,
        decided_by_name: row.decidedByName,
      })
      .select("id")
      .single();
    if (error) {
      if (error.code === "P0001" || /cap/i.test(error.message ?? "")) return { ok: false, error: error.message, code: "cap_reached" };
      if (error.code === "23505") return { ok: false, error: error.message, code: "conflict" };
      if (error.code === "42501") return { ok: false, error: error.message, code: "denied" };
      return { ok: false, error: error.message };
    }
    return { ok: true, id: data.id };
  }

  async decide(id: string, to: "approved" | "declined", actor: Actor): Promise<StoreResult> {
    // 486's guard sets decided_by from the session and refuses a self-decide.
    const { data, error } = await this.client
      .from("ops_access_members")
      // decided_by is set from the session by 486's guard (and a self-decide is refused there); sent here too so the intent is explicit.
      .update({ status: to, decided_at: new Date().toISOString(), decided_by: actor.userId, decided_by_name: actor.name })
      .eq("id", id)
      .eq("status", "pending")
      .select("id");
    if (error) return { ok: false, error: error.message, code: error.code === "42501" ? "denied" : undefined };
    if (!data?.length) return { ok: false, error: "conflict", code: "conflict" };
    return { ok: true, id };
  }

  async revoke(id: string, reason: RevokeReason | null): Promise<StoreResult> {
    const { data, error } = await this.client
      .from("ops_access_members")
      .update({ status: "revoked", revoked_at: new Date().toISOString(), revoked_reason: reason })
      .eq("id", id)
      .not("status", "in", "(revoked,declined)")
      .select("id");
    if (error) return { ok: false, error: error.message };
    if (!data?.length) return { ok: false, error: "conflict", code: "conflict" };
    return { ok: true, id };
  }

  async sign(id: string, sig: Signature): Promise<StoreResult> {
    // The acknowledgement is append-only; the member stamps come from the RPC
    // (or, for the demo, from DemoStore). Live sign goes through the RPC.
    const { error } = await this.client.rpc("ops_access_sign", {
      p_member_id: id,
      p_signer_name: sig.signerName,
      p_typed_signature: sig.typedSignature,
      p_version: sig.version,
      p_ip: sig.ip,
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true, id };
  }

  async tickWalkthrough(id: string): Promise<StoreResult> {
    const { error } = await this.client.rpc("ops_access_tick_walkthrough", { p_member_id: id });
    if (error) return { ok: false, error: error.message };
    return { ok: true, id };
  }

  async markFace(id: string): Promise<StoreResult> {
    const { error } = await this.client.rpc("ops_access_mark_face", { p_member_id: id });
    if (error) return { ok: false, error: error.message };
    return { ok: true, id };
  }

  async setCap(groupId: string, cap: number | null): Promise<StoreResult> {
    const { data, error } = await this.client.from("ops_access_groups").update({ cap }).eq("id", groupId).select("id");
    // 486 refuses a cap below the places held (race-safe); the service pre-checks for a friendly message.
    if (error) return { ok: false, error: error.message, code: /cap_below_held/.test(error.message) ? "conflict" : undefined };
    if (!data?.length) return { ok: false, error: "Not found", code: "not_found" };
    return { ok: true, id: groupId };
  }

  async setSeasonEnd(id: string, seasonEnd: string | null): Promise<StoreResult> {
    const { data, error } = await this.client.from("ops_access_members").update({ season_end: seasonEnd }).eq("id", id).select("id");
    if (error) return { ok: false, error: error.message };
    if (!data?.length) return { ok: false, error: "Not found", code: "not_found" };
    return { ok: true, id };
  }

  async alarmAllowedOnServer(): Promise<boolean> {
    const { data: auth } = await this.client.auth.getUser();
    const userId = auth?.user?.id;
    if (!userId) return false;
    const { data, error } = await this.client.rpc("ops_access_alarm_allowed", { p_user: userId });
    return !error && data === true;
  }

  /**
   * Through 486's ops_access_log_alarm() (r9: server-only). The actor is the
   * verified session's user; the DB looks up their name. A refusal over the
   * per-person cap is dropped by the DB (NULL id), which is not an error.
   */
  async logAlarm(entry: AlarmLogInput, actor: Actor): Promise<StoreResult> {
    const admin = this.admin();
    if (!admin || !this.server || actor.userId !== this.server.actorId) return { ok: false, error: "Alarm log unavailable" };
    const { data, error } = await admin.rpc("ops_access_log_alarm", {
      p_actor: this.server.actorId,
      p_command: entry.command,
      p_area: entry.area,
      p_result: entry.result,
      p_detail: entry.detail,
      p_olarm_status: entry.olarmStatus ?? null,
      p_state_after: entry.stateAfter ?? null,
      p_mock: entry.mock ?? false,
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true, id: typeof data === "string" ? data : undefined };
  }

  async findUserIdByEmail(email: string): Promise<string | null> {
    const { data, error } = await this.client.from("users").select("id").ilike("email", email.trim()).limit(2);
    // Exactly one match, or nothing.
    if (error || !data || data.length !== 1) return null;
    return String(data[0].id);
  }

  async linkUser(id: string, userId: string): Promise<StoreResult> {
    // 486's guard and 487's policy refuse this once any stamp exists.
    const { data, error } = await this.client
      .from("ops_access_members")
      .update({ user_id: userId })
      .eq("id", id)
      .is("user_id", null)
      .is("signed_at", null)
      .is("walkthrough_at", null)
      .is("face_enrolled_at", null)
      .select("id");
    if (error) return { ok: false, error: error.message, code: error.code === "42501" ? "denied" : undefined };
    if (!data?.length) return { ok: false, error: "conflict", code: "conflict" };
    return { ok: true, id };
  }

  /** 486's ops_access_olarm_claim() (r9: server-only; records who took the slot). */
  async claimOlarmSlot(kind: "action" | "read"): Promise<OlarmSlot> {
    const admin = this.admin();
    if (!admin || !this.server) return { ok: false, reason: "error", retryAfter: 0 };
    const { data, error } = await admin.rpc("ops_access_olarm_claim", { p_actor: this.server.actorId, p_kind: kind });
    if (error || !data || typeof data !== "object") return { ok: false, reason: "error", retryAfter: 0 };
    const d = data as { ok?: boolean; reason?: string; retry_after?: number };
    if (d.ok === true) return { ok: true };
    const retryAfter = Number.isFinite(d.retry_after) ? Math.max(1, Math.min(600, Number(d.retry_after))) : 20;
    const reason = d.reason === "user_limit" || d.reason === "busy" || d.reason === "fresh" ? d.reason : "error";
    return { ok: false, reason, retryAfter };
  }

  /** 486's ops_access_set_area_state() (r9: server-only; areas 1–8, alarm-allowed actor). */
  async setAreaState(area: number, state: AlarmAreaState["state"], label?: string | null) {
    const admin = this.admin();
    if (!admin || !this.server) return;
    await admin.rpc("ops_access_set_area_state", { p_actor: this.server.actorId, p_area: area, p_state: state, p_label: label ?? null });
  }

  async insertLockup(row: Omit<FailedLockup, "id" | "recordedAt">): Promise<StoreResult> {
    const { data, error } = await this.client
      .from("ops_access_failed_lockups")
      .insert({
        occurred_on: row.occurredOn,
        member_id: row.memberId,
        person_name: row.personName,
        note: row.note,
        missed: row.missed,
        checklist_version: row.checklistVersion,
        recorded_by_name: row.recordedByName,
      })
      .select("id")
      .single();
    if (error) return { ok: false, error: error.message };
    return { ok: true, id: data.id };
  }
}
