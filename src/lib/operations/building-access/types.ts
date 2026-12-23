// OPS Building Access: shared shapes. The same Snapshot feeds the live
// pages (read from 486's tables) and demo mode (in memory, fake names).

export type GroupKind = "core" | "sponsored";

export type AccessGroup = {
  id: string;
  name: string;
  kind: GroupKind;
  /** Null = exempt (no cap): every predetermined group. New groups default to 3; admins edit it per group. */
  cap: number | null;
  /** People may request this group for THEMSELVES (school leaders). Always needs an admin decision. */
  selfRequestAllowed: boolean;
  seasonal: boolean;
  /** When set, only leaders of this staff ministry (and admins) sponsor into the group. */
  ministryId: string | null;
};

/** requested → pending → approved (onboarding) → active (alarm on) → revoked. A cap failure never makes a row. */
export type MemberStatus = "pending" | "approved" | "active" | "declined" | "revoked";

export const REVOKE_REASONS = ["failed_lockup", "season_end", "sponsor_request", "left_group"] as const;
export type RevokeReason = (typeof REVOKE_REASONS)[number];

/** sponsored: a leader or admin put them forward. school_leader_self: they asked for themselves (no sponsor, never auto-approved). */
export type RequestType = "sponsored" | "school_leader_self";

export type AccessMember = {
  id: string;
  groupId: string;
  userId: string | null;
  requestType: RequestType;
  /** Does this person hold operations.access.face_enrol right now? Lets a face enroller enrol their own face. */
  personHoldsFaceEnrol: boolean;
  /** Does this person hold operations.access.walkthrough_signoff right now? Lets a holder sign off their own walkthrough (r6). */
  personHoldsWalkthroughSignoff: boolean;
  fullName: string;
  email: string | null;
  phone: string | null;
  sponsorId: string | null;
  sponsorName: string | null;
  reason: string | null;
  status: MemberStatus;
  /** Seasonal end date (yyyy-mm-dd). A field only: no cron acts on it yet. */
  seasonEnd: string | null;
  requestedAt: string;
  decidedAt: string | null;
  decidedByName: string | null;
  signedAt: string | null;
  signedName: string | null;
  conditionsVersion: string | null;
  walkthroughAt: string | null;
  walkthroughByName: string | null;
  /** Hub user who ticked the walkthrough: never the person (486 checks). */
  walkthroughById: string | null;
  faceEnrolledAt: string | null;
  faceEnrolledByName: string | null;
  /** Hub user who enrolled the face: never the person (486 checks). */
  faceEnrolledById: string | null;
  revokedAt: string | null;
  revokedReason: RevokeReason | null;
  /** r8: set by 486's guard when a removed person is reinstated; they sign again. */
  reinstatedAt: string | null;
};

export type AlarmCommand = "arm" | "stay" | "sleep" | "disarm";
export const ALARM_COMMANDS: readonly AlarmCommand[] = ["arm", "stay", "sleep", "disarm"];

/** An area's state as the Hub shows it (Olarm's strings are mapped in olarm.ts). */
export type AlarmState = "armed" | "disarmed" | "notready" | "stay" | "sleep" | "partial" | "pending" | "alarm" | "unknown";

export type AlarmLogEntry = {
  id: string;
  at: string;
  actorName: string;
  /** "unknown" = a refused attempt with a command we don't know. "read" = a failed state read. */
  command: AlarmCommand | "read" | "unknown";
  area: number;
  /** "unconfirmed": Olarm took the command but the state read back isn't what was asked for. */
  result: "ok" | "refused" | "error" | "unconfirmed";
  detail: string | null;
  /** r8: Olarm's HTTP status, when a call was made. */
  olarmStatus: number | null;
  /** r8: the area's state read back after the action. */
  stateAfter: AlarmState | null;
  mock: boolean;
};

export type AlarmAreaState = { area: number; label: string; state: AlarmState; updatedAt?: string | null };

export type FailedLockup = {
  id: string;
  occurredOn: string;
  memberId: string | null;
  personName: string;
  note: string | null;
  missed: string[];
  checklistVersion: string;
  recordedByName: string;
  recordedAt: string;
};

export type Viewer = {
  userId: string;
  name: string;
  /** Access admin: is_admin() or operations.access.admin. */
  isAdmin: boolean;
  /** Marks face enrolment done: operations.access.face_enrol only (H E). Being an admin is not enough. */
  canEnrolFace: boolean;
  /** Ticks a lockup walkthrough (anyone's, own included): operations.access.walkthrough_signoff only (r6). */
  canSignOffWalkthrough: boolean;
  /**
   * Alarm permission through the super_admin role (no list row, no onboarding).
   * True only for an ACTIVE account with a global super_admin role AND when the
   * database itself agrees (ops_access_alarm_allowed, migration 515), so the
   * screens never offer a press the server would refuse. Plain admins and
   * operations.access.admin holders are never true here.
   */
  alarmBySuperAdmin: boolean;
  /** Staff ministries this person leads: sponsors their own people. */
  leadsMinistryIds: string[];
  /** Leads at least one staff ministry. */
  isMinistryLeader: boolean;
};

export type DemoPersona = "admin" | "enroller" | "gideon" | "sponsor" | "school" | "member" | "returner";

/**
 * r8, an allow-list (olarm.ts): "live" only on VERCEL_ENV=production with
 * OLARM_API_TOKEN, OLARM_DEVICE_ID and OLARM_AREAS all valid; "mock" (the
 * in-memory alarm) only where demo mode is allowed (preview, local dev);
 * "off" everywhere else — "Alarm not connected yet", no buttons, no call.
 */
export type AlarmControl = "mock" | "off" | "live";

/** r8: how the last live state read went. "needs_attention" = Olarm refused the token. */
export type AlarmHealth = "ok" | "needs_attention" | "unreachable" | "cached";

export type Snapshot = {
  viewer: Viewer;
  groups: AccessGroup[];
  members: AccessMember[];
  alarmLog: AlarmLogEntry[];
  lockups: FailedLockup[];
  areas: AlarmAreaState[];
  alarmControl: AlarmControl;
  /** r8: set when the page tried a live state read. */
  alarmHealth?: AlarmHealth;
  /** Present only in demo mode. */
  demo?: { persona: DemoPersona };
};
