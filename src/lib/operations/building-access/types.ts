// OPS Building Access: shared shapes. The same Snapshot feeds the live
// pages (read from 486's tables) and demo mode (in memory, fake names).

export type GroupKind = "core" | "sponsored";

export type AccessGroup = {
  id: string;
  name: string;
  kind: GroupKind;
  /** Null for core groups: no cap. */
  cap: number | null;
  seasonal: boolean;
  /** When set, only leaders of this staff ministry (and admins) sponsor into the group. */
  ministryId: string | null;
};

/** requested → pending → approved (onboarding) → active (alarm on) → revoked. A cap failure never makes a row. */
export type MemberStatus = "pending" | "approved" | "active" | "declined" | "revoked";

export const REVOKE_REASONS = ["failed_lockup", "season_end", "sponsor_request", "left_group"] as const;
export type RevokeReason = (typeof REVOKE_REASONS)[number];

export type AccessMember = {
  id: string;
  groupId: string;
  userId: string | null;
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
  faceEnrolledAt: string | null;
  faceEnrolledByName: string | null;
  revokedAt: string | null;
  revokedReason: RevokeReason | null;
};

export type AlarmCommand = "arm" | "disarm" | "stay";
export const ALARM_COMMANDS: readonly AlarmCommand[] = ["arm", "disarm", "stay"];

export type AlarmLogEntry = {
  id: string;
  at: string;
  actorName: string;
  command: AlarmCommand;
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
  /** Marks face enrolment done (H E): is_admin() or operations.access.face_enrol. */
  canEnrolFace: boolean;
  /** Staff ministries this person leads: sponsors their own people. */
  leadsMinistryIds: string[];
  /** Leads at least one staff ministry. */
  isMinistryLeader: boolean;
};

export type DemoPersona = "admin" | "sponsor" | "member";

export type Snapshot = {
  viewer: Viewer;
  groups: AccessGroup[];
  members: AccessMember[];
  alarmLog: AlarmLogEntry[];
  lockups: FailedLockup[];
  areas: AlarmAreaState[];
  /** Present only in demo mode. */
  demo?: { persona: DemoPersona };
};
