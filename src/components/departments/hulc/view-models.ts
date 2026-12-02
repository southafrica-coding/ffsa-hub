/**
 * UI-only view models.
 *
 * Everything the phase 1 contract covers (responses, counters, gaps, nights, inbox, owners,
 * viewer, connect and guest bodies) is imported from @/lib/hulc/contract instead. What is
 * left here has NO endpoint yet, so the screens that use it are built but not wired to any
 * page. Each section says which.
 */
import type { HulcResponse, HulcStage } from "@/lib/hulc/contract";

// ---------------------------------------------------------------------------
// After the connect card: "This week at …"
// NOT IN CONTRACT YET: nothing returns a campus's events for a token.
// ---------------------------------------------------------------------------

export interface ThisWeekItem {
  id: string;
  /** e.g. "Sunday service" */
  label: string;
  /** e.g. "Sun 10:00" */
  when: string;
}

// ---------------------------------------------------------------------------
// Core team home ("my people") and the person screen.
// NOT IN CONTRACT YET: phase 1 has no "my people" list and no person endpoint.
// ---------------------------------------------------------------------------

export interface PersonFlags {
  optedOut: boolean;
  noContact: boolean;
  under18: boolean;
}

export type DueKind = "overdue" | "today" | "week";

/** Who can own people. Only core team carry the HULC_CORE_TEAM_CAP limit. */
export type OwnerKind = "captain" | "core_team" | "follow_up_helper" | "national_admin";

export interface MyPersonRow {
  personId: string;
  displayName: string;
  stage: HulcStage;
  dueKind: DueKind;
  /** e.g. "2 days late", "Today", "Fri" */
  dueLabel: string;
  /** e.g. "Send a first message" */
  nextStep: string;
  campusColour: string;
  flags: PersonFlags;
}

export interface StoryEntry {
  id: string;
  /** e.g. "Thu 4 Dec" */
  whenLabel: string;
  text: string;
  byName?: string | null;
}

export interface PersonView {
  id: string;
  firstName: string;
  surname: string | null;
  stage: HulcStage;
  campusName: string;
  campusColour: string;
  ownerName: string | null;
  phoneE164: string | null;
  responses: HulcResponse[];
  nextStep: { label: string; dueLabel: string } | null;
  /** Whether a prayer need exists. The text itself is only passed in once revealed. */
  hasPrayerNeed: boolean;
  story: StoryEntry[];
  flags: PersonFlags;
  guardian?: { name: string | null; phoneE164: string | null } | null;
  /** Opted-out view: what was kept and what was deleted. */
  optedOutKept?: string[];
  optedOutDeleted?: string[];
}

// ---------------------------------------------------------------------------
// Invites and first sign-in.
// NOT IN CONTRACT YET: no invite or setup endpoint in phase 1.
// ---------------------------------------------------------------------------

export interface CampusOption {
  id: string;
  name: string;
  /** A CSS colour for the campus tile and left borders. */
  colour: string;
}

export type InviteRole = "host" | "core_team" | "follow_up_helper";

export interface NightOption {
  id: string;
  label: string;
}

export interface InviteDraft {
  role: InviteRole;
  name: string;
  phoneE164: string;
  email: string;
  campusId: string;
  /** Only for hosts. */
  nightId: string | null;
}

export interface InviteSent {
  name: string;
  link: string;
  /** The WhatsApp message to send with the link. */
  message: string;
  /** e.g. "Fri 12 Dec" */
  expiresLabel: string;
}

export type SetupState = "ready" | "email_mismatch" | "expired";

export interface SetupInfo {
  state: SetupState;
  invitedName: string;
  /** The address the invite was sent to, shown so they sign in with the same one. */
  email: string;
  role: InviteRole;
  campusName: string;
}

// ---------------------------------------------------------------------------
// Staff overview card.
// NOT IN CONTRACT YET: no counts endpoint for the department overview.
// ---------------------------------------------------------------------------

export interface FollowUpCounts {
  waiting: number;
  overdue: number;
  active: number;
}
