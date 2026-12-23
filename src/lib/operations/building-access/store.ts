// OPS Building Access: where the data lives. Two stores share one shape:
// the live store (486's tables through the user's RLS client) and the demo
// store (a Snapshot in memory, never the database).

import type { AccessMember, AlarmAreaState, AlarmLogEntry, FailedLockup, MemberStatus, Snapshot, Viewer } from "./types";

/** Who is acting. The live store ignores it (the database uses the session); the demo store uses it. */
export type Actor = Pick<Viewer, "userId" | "name" | "canEnrolFace" | "canSignOffWalkthrough">;

export type World = Omit<Snapshot, "viewer" | "demo" | "alarmControl">;

export type NewMember = Pick<
  AccessMember,
  "groupId" | "userId" | "requestType" | "fullName" | "email" | "phone" | "sponsorId" | "sponsorName" | "reason" | "seasonEnd" | "status" | "decidedAt" | "decidedByName"
>;

export type StoreResult = { ok: true; id?: string } | { ok: false; error: string; code?: "cap_reached" | "conflict" | "not_found" | "denied" };

export type AlarmLogInput = Pick<AlarmLogEntry, "command" | "area" | "result" | "detail"> &
  Partial<Pick<AlarmLogEntry, "olarmStatus" | "stateAfter" | "mock">>;

/** "fresh" (reads only): the shared cached state is under 20 s old, so no Olarm call is needed. */
export type OlarmSlot = { ok: true } | { ok: false; reason: "busy" | "user_limit" | "fresh" | "error"; retryAfter: number };

export type Signature = { typedSignature: string; signerName: string; version: string; ip: string | null };

export interface AccessStore {
  readonly mode: "demo" | "live";
  load(): Promise<World | null>;
  insertMember(row: NewMember): Promise<StoreResult>;
  /** Compare-and-set on status, so the first decision wins. */
  decide(id: string, to: "approved" | "declined", actor: Actor): Promise<StoreResult>;
  revoke(id: string, reason: AccessMember["revokedReason"], byName: string): Promise<StoreResult>;
  sign(id: string, sig: Signature): Promise<StoreResult>;
  tickWalkthrough(id: string, actor: Actor): Promise<StoreResult>;
  markFace(id: string, actor: Actor): Promise<StoreResult>;
  /** null = exempt (no cap). */
  setCap(groupId: string, cap: number | null): Promise<StoreResult>;
  setSeasonEnd(id: string, seasonEnd: string | null): Promise<StoreResult>;
  /** The database's own "active + onboarded" check for the caller (486's ops_access_alarm_allowed). */
  alarmAllowedOnServer(): Promise<boolean>;
  /** Actor is set by the store/RPC from the session, never by the caller (S4). Never pass a token or PIN in detail. */
  logAlarm(entry: AlarmLogInput, actor: Actor): Promise<StoreResult>;
  /**
   * r8/r9: a slot for one Olarm call (486's ops_access_olarm_claim, server-only):
   * alarm-allowed people only. Presses: one per 20 s for everyone, 4 that
   * reached Olarm per 2 min per person. Reads: their own budget (one per
   * 20 s, none while the shared cache is under 20 s old), so a page-open
   * read never blocks a press.
   */
  claimOlarmSlot(kind: "action" | "read"): Promise<OlarmSlot>;
  /** Hub user id for an email, or null. */
  findUserIdByEmail(email: string): Promise<string | null>;
  /** Link an unlinked, unstamped row to a Hub user (486 freezes it after any stamp). */
  linkUser(id: string, userId: string, actor: Actor): Promise<StoreResult>;
  /** Cache what Olarm last reported for an area (label: the Olarm app's name, when known). */
  setAreaState(area: number, state: AlarmAreaState["state"], label?: string | null): Promise<void>;
  insertLockup(row: Omit<FailedLockup, "id" | "recordedAt">): Promise<StoreResult>;
}

export const DECIDABLE: readonly MemberStatus[] = ["pending"];
