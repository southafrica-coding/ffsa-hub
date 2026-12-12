/**
 * UI-only view models.
 *
 * Everything the phase 1 contract covers (responses, counters, gaps, nights, guests, inbox,
 * owners, viewer, the person screen, roles and invites, connect and guest bodies) is imported
 * from @/lib/hulc/contract instead. What is left here is either a UI shape built from contract
 * data (pickers) or has NO endpoint yet; each section says which.
 */
import type { HulcCampusOption, HulcRole } from "@/lib/hulc/contract";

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
// Invites (wired to POST roles). Campuses from GET campuses (can.manageTeam); nights from
// GET nights.
// ---------------------------------------------------------------------------

/** The part of HulcCampusOption a picker needs. */
export type CampusOption = Pick<HulcCampusOption, "id" | "name">;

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
