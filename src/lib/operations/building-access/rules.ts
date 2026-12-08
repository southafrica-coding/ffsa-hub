// OPS Building Access: the rules, as pure functions. The API, demo mode
// and the tests all use these; migration 486 enforces the same rules in
// the database (cap trigger, status trigger, RPC checks).

import type { AccessGroup, AccessMember, MemberStatus, Viewer } from "./types";

/** Statuses that hold a place against a group's cap. */
export const HOLDS_A_PLACE: readonly MemberStatus[] = ["pending", "approved", "active"];

export type CapCheck = { ok: boolean; used: number; cap: number | null };

/** Room left in the group? Core groups (cap null) always have room. */
export function capCheck(group: AccessGroup, members: readonly AccessMember[]): CapCheck {
  const used = members.filter((m) => m.groupId === group.id && HOLDS_A_PLACE.includes(m.status)).length;
  if (group.cap === null) return { ok: true, used, cap: null };
  return { ok: used < group.cap, used, cap: group.cap };
}

export type Onboarding = { signed: boolean; walkthrough: boolean; face: boolean; complete: boolean; done: number };

export function onboarding(m: AccessMember): Onboarding {
  const signed = !!m.signedAt;
  const walkthrough = !!m.walkthroughAt;
  const face = !!m.faceEnrolledAt;
  return { signed, walkthrough, face, complete: signed && walkthrough && face, done: [signed, walkthrough, face].filter(Boolean).length };
}

/**
 * All three gates done AND valid (486's ops_access_gates_valid, same rule):
 * the row is linked to a Hub user; the walkthrough was not the person's own,
 * except a face enroller who enrolled their own face; the face was not the
 * person's own, except a face enroller (they may enrol their own). There is
 * no rule between the walkthrough giver and the face giver: the same other
 * person may do both.
 */
export function gatesValid(m: AccessMember): boolean {
  if (!m.userId || !onboarding(m).complete || !m.walkthroughById || !m.faceEnrolledById) return false;
  const walkOk = m.walkthroughById !== m.userId || (m.faceEnrolledById === m.userId && m.personHoldsFaceEnrol);
  const faceOk = m.faceEnrolledById !== m.userId || m.personHoldsFaceEnrol;
  return walkOk && faceOk;
}

/** Status after a change: approved becomes active only once the gates are done and valid. */
export function settledStatus(m: AccessMember): MemberStatus {
  if (m.status === "approved" && gatesValid(m)) return "active";
  if (m.status === "active" && !gatesValid(m)) return "approved";
  return m.status;
}

/** The only way alarm permission is on: active, linked, and all three gates done by others. */
export function alarmAllowed(m: AccessMember | null | undefined): boolean {
  return !!m && m.status === "active" && gatesValid(m);
}

/** Any onboarding stamp at all: from then on the Hub account link is frozen. */
export function hasAnyStamp(m: AccessMember): boolean {
  return !!(m.signedAt || m.walkthroughAt || m.faceEnrolledAt);
}

/** Past the seasonal end date. A flag only: no job removes anyone yet. */
export function seasonEnded(m: AccessMember, today: string): boolean {
  return !!m.seasonEnd && m.seasonEnd < today && (m.status === "active" || m.status === "approved");
}

/**
 * Access admins add people to any group (core groups are admins only).
 * Ministry leaders sponsor their own people into capped (sponsored) groups.
 */
export function canSponsorInto(viewer: Viewer, group: AccessGroup): boolean {
  if (viewer.isAdmin) return true;
  if (group.kind !== "sponsored" || !viewer.isMinistryLeader) return false;
  return group.ministryId === null || viewer.leadsMinistryIds.includes(group.ministryId);
}

/** The school-leader funnel: this group takes requests from the person themselves. */
export function selfRequestGroup(groups: readonly AccessGroup[]): AccessGroup | null {
  return groups.find((g) => g.selfRequestAllowed && g.kind === "sponsored") ?? null;
}

/** Approve / decline: an access admin who is neither the person nor the sponsor (a self-request has no sponsor). */
export function canDecide(viewer: Viewer, m: AccessMember): boolean {
  return viewer.isAdmin && m.status === "pending" && m.userId !== viewer.userId && m.sponsorId !== viewer.userId;
}

/** Link a Hub account: admins, unlinked rows with no stamps, never to yourself (checked at link time). */
export function canLinkUser(viewer: Viewer, m: AccessMember): boolean {
  return viewer.isAdmin && !m.userId && !hasAnyStamp(m) && (m.status === "pending" || m.status === "approved");
}

export function canSponsor(viewer: Viewer): boolean {
  return viewer.isAdmin || viewer.isMinistryLeader;
}

/** The viewer's own list row, if any. */
export function ownMember(viewer: Viewer, members: readonly AccessMember[]): AccessMember | null {
  return members.find((m) => m.userId === viewer.userId && m.status !== "declined" && m.status !== "revoked") ?? null;
}

const ONBOARDING: readonly MemberStatus[] = ["approved", "active"];

/** The person signs for themselves; an admin may capture it in person. */
export function canSign(viewer: Viewer, m: AccessMember): boolean {
  return ONBOARDING.includes(m.status) && !!m.userId && (m.userId === viewer.userId || viewer.isAdmin);
}

/**
 * An existing, fully onboarded list member ticks off the walkthrough, never
 * their own (a face enroller finishing their own onboarding is the one
 * exception). Admins may sign off the first wave (the one-time rule).
 */
export function canTickWalkthrough(viewer: Viewer, m: AccessMember, members: readonly AccessMember[]): boolean {
  if (!ONBOARDING.includes(m.status) || !m.userId) return false;
  if (m.userId === viewer.userId) {
    // Your own walkthrough: only a face enroller finishing their own onboarding,
    // and not if someone else already enrolled their face (it would never count).
    return viewer.canEnrolFace && !(m.faceEnrolledAt && m.faceEnrolledById !== m.userId);
  }
  if (viewer.isAdmin) return true;
  return alarmAllowed(ownMember(viewer, members));
}

export function canMarkFace(viewer: Viewer, m: AccessMember): boolean {
  if (!ONBOARDING.includes(m.status) || !m.userId || !viewer.canEnrolFace) return false;
  // A face enroller may enrol their own face. If the person already ticked their
  // own walkthrough, only they may (otherwise it would never count).
  if (m.userId !== viewer.userId && m.walkthroughById === m.userId) return false;
  return true;
}

/** Who may see a row: admins all, sponsors theirs, the person their own, active list members (to tick walkthroughs). */
export function canSeeMember(viewer: Viewer, m: AccessMember, members: readonly AccessMember[]): boolean {
  return viewer.isAdmin || viewer.canEnrolFace || m.sponsorId === viewer.userId || m.userId === viewer.userId || alarmAllowed(ownMember(viewer, members));
}

/** Valid yyyy-mm-dd. */
export function isIsoDate(v: unknown): v is string {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
}

export const STATUS_LABEL: Record<MemberStatus, string> = {
  pending: "Waiting for OPS",
  approved: "Onboarding",
  active: "Alarm on",
  declined: "Declined",
  revoked: "Removed",
};

export const STATUS_TONE: Record<MemberStatus, "good" | "warn" | "bad" | "quiet"> = {
  pending: "warn",
  approved: "quiet",
  active: "good",
  declined: "bad",
  revoked: "bad",
};
