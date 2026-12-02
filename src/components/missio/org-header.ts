import { orgHref } from "./access";
import type { OrgSwitcherOrg } from "./use-org-switcher";

/** Seeded `organisations.name` for slug `ffsa` (migration 329). */
export const FFSA_ORG_NAME = "Fire & Fragrance South Africa";

export const BACK_TO_FFSA_HUB = "Back to FFSA Hub";

export type OrgHeaderState =
  | { kind: "switcher"; orgs: OrgSwitcherOrg[] }
  | { kind: "back" }
  | { kind: "static"; name: string };

/**
 * Staff-type roles on `user_roles`. Membership-only roles are not staff:
 * `student`, `community_member`, and `self_service` (`src/lib/auth/membership-roles.ts`).
 * The other names are the roles seeded in migrations 003, 004, 013, 084, 127,
 * 131, 137, 157, 248, and 292.
 */
export const FFSA_STAFF_ROLES = new Set([
  "super_admin",
  "admin",
  "staff",
  "events_admin",
  "program_leader",
  "team_leader",
  "finance_admin",
  "comms_admin",
  "mission_leader",
  "prayer_room_admin",
  "ministry_leader",
  "vehicle_manager",
  "booking_manager",
  "leadership_team",
  "legal_admin",
  "finance_office",
  "school_leader",
]);

export function isFfsaStaffRole(name: string): boolean {
  return FFSA_STAFF_ROLES.has(name.trim());
}

/**
 * `/api/missio/me` lists `org_staff_roles` only. FFSA staff roles live on
 * `user_roles` and are not in that list, so a pastor comes back with one org
 * named "Missio".
 *
 * Anyone who can open Missio gets the switcher (Jack, 2 Dec 2026). The FFSA
 * side goes to /dashboard for FFSA staff and to /profile for a student,
 * community member, or self-service user, who has no dashboard.
 *
 * An empty or missing org list is a real link home. When the platform-role
 * read failed we can't pick the FFSA link, so it's the link home too.
 */
export function missioOrgHeader(input: {
  orgs: Array<{ id: string; slug: string; name: string }> | null;
  /** Names from GET /api/me `roles`. Null when that read failed. */
  ffsaRoleNames: readonly string[] | null;
  /**
   * The viewer can open Missio. Only then is FFSA added beside it. A list
   * that already has two orgs still switches, matching the previous header.
   */
  allowPlatformFfsa?: boolean;
}): OrgHeaderState {
  if (input.orgs == null || input.orgs.length === 0) return { kind: "back" };

  const missio = input.orgs.find((org) => org.slug === "missio");
  const ffsa = input.orgs.find((org) => org.slug === "ffsa");
  const ffsaStaff = (input.ffsaRoleNames ?? []).some((name) => isFfsaStaffRole(name));
  const addFfsa = input.allowPlatformFfsa !== false && input.ffsaRoleNames != null;

  const options: OrgSwitcherOrg[] = input.orgs.map((org) => ({
    id: org.id,
    slug: org.slug,
    name: org.name,
    // An FFSA org row is FFSA membership in its own right: keep /dashboard.
    href: orgHref(org.slug),
  }));

  if (!ffsa && addFfsa) {
    options.unshift({
      id: "ffsa",
      slug: "ffsa",
      name: FFSA_ORG_NAME,
      href: orgHref("ffsa", { ffsaStaff }),
    });
  }

  if (options.length > 1) return { kind: "switcher", orgs: options };

  // One org, and we could not check platform roles. Don't leave a dead label.
  if (input.ffsaRoleNames == null && !ffsa) return { kind: "back" };

  return { kind: "static", name: missio?.name ?? input.orgs[0]?.name ?? "Missio" };
}

/** True when the Missio org list cannot see FFSA, so platform roles must be read. */
export function needsPlatformRoleLookup(orgs: Array<{ slug: string }> | null | undefined): boolean {
  if (!orgs || orgs.length === 0) return false;
  const hasMissio = orgs.some((org) => org.slug === "missio");
  const hasFfsa = orgs.some((org) => org.slug === "ffsa");
  return hasMissio && !hasFfsa;
}
