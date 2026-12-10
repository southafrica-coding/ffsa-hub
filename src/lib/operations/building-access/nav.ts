// Finding Building Access from the Hub menu and the dashboard.
//
// One question, asked of the page's own rule: canOpenAccess (access.ts). So the
// menu entry shows to exactly the people the page lets in, and nobody else.
//
//   canOpen  → the "Building access" entry in the Operations menu (sidebar and
//              phone drawer), via getSidebarAccess → permittedModules
//   isAdmin  → an access admin (the operations.access.admin grant, or an admin
//              role): the dashboard's "Building access" link, which they get even
//              when they are not on the access list and so have no alarm shortcut
//
// Read-only: users, roles, permissions, ministry leaders and the viewer's own
// list row. No write, no Olarm call. Any error means "no" (never a broken menu).

import { ACCESS_ADMIN_KEY, ACCESS_FACE_KEY, ACCESS_WALKTHROUGH_KEY, canOpenAccess, loadViewer } from "./access";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export type AccessNav = { canOpen: boolean; isAdmin: boolean };

export const NO_ACCESS_NAV: AccessNav = { canOpen: false, isAdmin: false };

export async function accessNavFor(client: Client, userId: string | null | undefined): Promise<AccessNav> {
  if (!userId) return NO_ACCESS_NAV;
  try {
    const viewer = await loadViewer(client, userId);
    if (!viewer) return NO_ACCESS_NAV; // unknown or deactivated account
    const canOpen = await canOpenAccess(client, viewer);
    return { canOpen, isAdmin: viewer.isAdmin };
  } catch {
    return NO_ACCESS_NAV;
  }
}

// ── The same rule from what the sidebar has already loaded ──
//
// getSidebarAccess runs on every page and has a round-trip budget. It already
// holds the person's roles and every permission they have, so it asks only the
// two things it can't know (accessNavFacts) and decides with canOpenFromFacts.
// This is canOpenAccess for an active person, restated; nav.test.ts and
// sidebar-access.test.ts run the same people through both so they cannot drift.

/** The three grants that open the pages (access admin, face enroller, walkthrough sign-off). */
export const ACCESS_OPEN_KEYS: ReadonlySet<string> = new Set([ACCESS_ADMIN_KEY, ACCESS_FACE_KEY, ACCESS_WALKTHROUGH_KEY]);

export type AccessNavFacts = { leadsMinistry: boolean; onList: boolean };

export const NO_ACCESS_NAV_FACTS: AccessNavFacts = { leadsMinistry: false, onList: false };

/** A ministry leader, or someone with a pending/approved/active list row. Read-only; any error is "no". */
export async function accessNavFacts(client: Client, userId: string): Promise<AccessNavFacts> {
  try {
    const [lead, member] = await Promise.all([
      // As loadViewer: an active leader of an active staff ministry.
      client
        .from("staff_ministry_members")
        .select("staff_ministry_id, staff_ministries!inner(is_active)")
        .eq("user_id", userId)
        .eq("status", "active")
        .eq("member_role", "leader")
        .eq("staff_ministries.is_active", true)
        .limit(1),
      // As canOpenAccess: the person's own list row (a missing 486 table is just "no").
      client.from("ops_access_members").select("id").eq("user_id", userId).in("status", ["pending", "approved", "active"]).limit(1),
    ]);
    return {
      leadsMinistry: !lead.error && (lead.data?.length ?? 0) > 0,
      onList: !member.error && (member.data?.length ?? 0) > 0,
    };
  } catch {
    return NO_ACCESS_NAV_FACTS;
  }
}

/** `adminRole`: an unscoped admin or super_admin role. `permissionKeys`: the person's unscoped grants. */
export function canOpenFromFacts(f: AccessNavFacts & { adminRole: boolean; permissionKeys: Iterable<string> }): boolean {
  if (f.adminRole || f.leadsMinistry || f.onList) return true;
  for (const key of f.permissionKeys) if (ACCESS_OPEN_KEYS.has(key)) return true;
  return false;
}
