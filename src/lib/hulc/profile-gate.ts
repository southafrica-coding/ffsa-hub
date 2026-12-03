// Should the staff profile-completion block (passport, insurance, staff
// agreements) be skipped for this viewer? Yes only for a HULC-role-only
// person: HULC_FOLLOW_UP_ENABLED on, a live HULC role, no FFSA staff landing
// role, and no active department membership. Otherwise a host could not reach
// the live counter on the night. Fail closed (any error: do not skip).
//
// Backend provides the decision; the gate component is Hub UI's file
// (src/components/profile-completion-gate.tsx). UI wiring, after the
// `if (!profile)` check:
//
//   if (await hulcSkipsStaffProfileGate(supabase, user.id)) return <>{children}</>;
//
// (or a lighter name-and-contact check in its place, UI's choice).

import { hasFfsaLandingRole } from "@/lib/auth/post-login";
import { hulcFollowUpEnabled } from "./flags";
import { callerHasLiveHulcRole } from "./viewer";
import type { Client } from "./store";

type RoleNameRow = { roles: { name: string } | { name: string }[] | null };

export async function hulcSkipsStaffProfileGate(user: Client, userId: string): Promise<boolean> {
  if (!hulcFollowUpEnabled() || !userId) return false;
  try {
    const [hulc, roles, memberships] = await Promise.all([
      callerHasLiveHulcRole(user),
      user.from("user_roles").select("roles!inner(name)").eq("user_id", userId),
      user.from("staff_ministry_members").select("staff_ministry_id").eq("user_id", userId).eq("status", "active").limit(1),
    ]);
    if (!hulc || roles.error || memberships.error) return false;
    const names = ((roles.data ?? []) as RoleNameRow[]).flatMap((row) =>
      Array.isArray(row.roles) ? row.roles.map((r) => r.name) : row.roles ? [row.roles.name] : []
    );
    if (hasFfsaLandingRole(names)) return false;
    return (memberships.data ?? []).length === 0;
  } catch {
    return false;
  }
}
