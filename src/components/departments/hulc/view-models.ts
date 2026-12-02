/**
 * UI-only view models.
 *
 * Everything the phase 1 contract covers (responses, counters, gaps, nights, guests, inbox,
 * owners, viewer, the person screen, roles and invites, connect and guest bodies) is imported
 * from @/lib/hulc/contract instead. What is left here is either a UI shape built from contract
 * data (pickers) or has NO endpoint yet; each section says which.
 */
import type { HulcRole, HulcStage } from "@/lib/hulc/contract";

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
// Core team home ("my people").
// NOT IN CONTRACT YET: phase 1 has no "my people" list, so core-home.tsx isn't wired.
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

// ---------------------------------------------------------------------------
// Invites (wired to POST roles). Pickers built from GET nights: there is no campus list
// endpoint, so the campuses offered are the ones the viewer can see a night for.
// ---------------------------------------------------------------------------

export interface CampusOption {
  id: string;
  name: string;
  /** A CSS colour for the campus tile and left borders. */
  colour: string;
}

/** The roles a captain invites from the team screen (campus scope). */
export type InviteRole = Extract<HulcRole, "host" | "core_team" | "follow_up_helper">;

export interface NightOption {
  id: string;
  campusId: string;
  label: string;
  /** ISO. A host can only be added to a night within the window in @/lib/hulc/grants. */
  startsAt: string;
}

// ---------------------------------------------------------------------------
// First sign-in (/setup).
// NOT IN CONTRACT YET: the invite email's setup link is Backend's auth flow; nothing gives the
// UI the invite's state, so SetupView isn't wired.
// ---------------------------------------------------------------------------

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
