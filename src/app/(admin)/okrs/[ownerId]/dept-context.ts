// Server-side reads for the department header: cluster (for the colour) and
// leaders (context only). Read-only; nothing here writes.

import { hydrateUserNames } from "@/services/okrs";
import { leaderNames, shortName, type LeaderRow } from "./dept-model";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

/**
 * A staff ministry's cluster and leaders' short names. The membership rows are
 * read with the caller's client (RLS decides), the names with the admin
 * client, as the check-in authors already are: public.users is
 * own-row-or-admin, so a plain join would hand most readers nulls.
 *
 * Any failure degrades to "no colour, no leaders line" rather than failing the
 * page: both are context, not content.
 */
export async function loadDeptContext(
  supabase: Client,
  ministryId: string
): Promise<{ cluster: string | null; leaders: string[] }> {
  try {
    const [clusterRes, membersRes] = await Promise.all([
      supabase.from("staff_ministries").select("cluster").eq("id", ministryId).maybeSingle(),
      supabase
        .from("staff_ministry_members")
        .select("user_id, member_role, is_point_leader, status")
        .eq("staff_ministry_id", ministryId)
        .order("created_at", { ascending: true }),
    ]);
    const cluster = (clusterRes?.data?.cluster as string | null | undefined) ?? null;
    const rows = (membersRes?.error ? [] : membersRes?.data ?? []) as LeaderRow[];
    const leaderRows = rows.filter((r) => r.member_role === "leader" || r.is_point_leader);
    if (leaderRows.length === 0) return { cluster, leaders: [] };
    const names = await hydrateUserNames(leaderRows.map((r) => r.user_id));
    const short: Record<string, string> = {};
    for (const [id, n] of Object.entries(names)) {
      const sn = shortName(n);
      if (sn) short[id] = sn;
    }
    return { cluster, leaders: leaderNames(leaderRows, short) };
  } catch {
    return { cluster: null, leaders: [] };
  }
}
