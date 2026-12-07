// OPS Building Access: where the data lives. Two stores share one shape:
// the live store (486's tables through the user's RLS client) and the demo
// store (a Snapshot in memory, never the database).

import type { AccessMember, AlarmAreaState, AlarmLogEntry, FailedLockup, MemberStatus, Snapshot } from "./types";

export type World = Omit<Snapshot, "viewer" | "demo">;

export type NewMember = Pick<
  AccessMember,
  "groupId" | "userId" | "fullName" | "email" | "phone" | "sponsorId" | "sponsorName" | "reason" | "seasonEnd" | "status" | "decidedAt" | "decidedByName"
>;

export type StoreResult = { ok: true; id?: string } | { ok: false; error: string; code?: "cap_reached" | "conflict" | "not_found" | "denied" };

export type Signature = { typedSignature: string; signerName: string; version: string; ip: string | null };

export interface AccessStore {
  readonly mode: "demo" | "live";
  load(): Promise<World | null>;
  insertMember(row: NewMember): Promise<StoreResult>;
  /** Compare-and-set on status, so the first decision wins. */
  decide(id: string, to: "approved" | "declined", byName: string): Promise<StoreResult>;
  revoke(id: string, reason: AccessMember["revokedReason"], byName: string): Promise<StoreResult>;
  sign(id: string, sig: Signature): Promise<StoreResult>;
  tickWalkthrough(id: string, byName: string): Promise<StoreResult>;
  markFace(id: string, byName: string): Promise<StoreResult>;
  setCap(groupId: string, cap: number): Promise<StoreResult>;
  setSeasonEnd(id: string, seasonEnd: string | null): Promise<StoreResult>;
  /** The database's own "active + onboarded" check for the caller (486's ops_access_alarm_allowed). */
  alarmAllowedOnServer(): Promise<boolean>;
  logAlarm(entry: Omit<AlarmLogEntry, "id" | "at">): Promise<StoreResult>;
  setAreaState(area: number, state: AlarmAreaState["state"]): Promise<void>;
  insertLockup(row: Omit<FailedLockup, "id" | "recordedAt">): Promise<StoreResult>;
}

export const DECIDABLE: readonly MemberStatus[] = ["pending"];
