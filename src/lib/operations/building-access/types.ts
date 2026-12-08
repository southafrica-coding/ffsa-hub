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
};

export type AlarmCommand = "arm" | "disarm" | "stay";
export const ALARM_COMMANDS: readonly AlarmCommand[] = ["arm", "disarm", "stay"];

export type AlarmLogEntry = {
  id: string;
  at: string;
  actorName: string;
  /** "unknown" = a refused attempt with a command we don't know. */
  command: AlarmCommand | "unknown";
  area: number;
  result: "ok" | "refused" | "error";
  detail: string | null;
  mock: boolean;
};

export type AlarmAreaState = { area: number; label: string; state: "armed" | "disarmed" | "stay" | "unknown" };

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
  /** Staff ministries this person leads: sponsors their own people. */
  leadsMinistryIds: string[];
  /** Leads at least one staff ministry. */
  isMinistryLeader: boolean;
};

export type DemoPersona = "admin" | "enroller" | "gideon" | "sponsor" | "school" | "member";

/**
 * "mock": the in-memory mock alarm (demo, preview, local). "off": production
 * without OPS_ACCESS_ALARM_ENABLED — the buttons are hidden and the server
 * refuses. "live": production with the flag (a real Olarm client; until it
 * exists the server answers "not connected", never "done").
 */
export type AlarmControl = "mock" | "off" | "live";

export type Snapshot = {
  viewer: Viewer;
  groups: AccessGroup[];
  members: AccessMember[];
  alarmLog: AlarmLogEntry[];
  lockups: FailedLockup[];
  areas: AlarmAreaState[];
  alarmControl: AlarmControl;
  /** Present only in demo mode. */
  demo?: { persona: DemoPersona };
};
