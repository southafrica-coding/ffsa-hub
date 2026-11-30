import { redirect, notFound } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { getMinistry } from "@/services/ministries";
import {
  getCycleBySlug,
  getCurrentCycle,
  getOkrTeam,
  listCycles,
  listObjectives,
} from "@/services/okrs";
import { callerCanEditMinistryOkrs } from "@/lib/auth/check-okr-access";
import type { OkrCycle, OkrObjective } from "@/types/okrs";
import { loadDeptContext } from "./dept-context";
import { DeptOkrs } from "./dept-okrs";

/**
 * One department's OKRs. The group is a staff ministry or an OKR-only team —
 * the id in the URL could be either, so both are looked up and whichever
 * answers wins. They render identically; only edit rights, the colour and the
 * leaders line differ (a team has no cluster and no roster).
 */
export default async function OwnerOkrsPage({
  params,
  searchParams,
}: {
  params: Promise<{ ownerId: string }>;
  searchParams: Promise<{ cycle?: string }>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { ownerId } = await params;
  const { cycle: cycleSlug } = await searchParams;

  const [{ data: ministry }, { data: team }, cyclesRes, currentRes] = await Promise.all([
    getMinistry(supabase, ownerId),
    getOkrTeam(supabase, ownerId),
    listCycles(supabase),
    getCurrentCycle(supabase),
  ]);
  const owner = (ministry ?? team) as { name: string } | null;
  if (!owner) notFound();
  const isTeam = !ministry && !!team;

  const cycles = (cyclesRes.data ?? []) as OkrCycle[];
  const requested = cycleSlug ? (await getCycleBySlug(supabase, cycleSlug)).data : null;
  const cycle = (requested ?? currentRes.data ?? cycles[0] ?? null) as OkrCycle | null;
  if (!cycle) notFound();

  const [objectivesRes, canEditOwner, context] = await Promise.all([
    listObjectives(supabase, {
      cycleId: cycle.id,
      ministryId: isTeam ? undefined : ownerId,
      teamId: isTeam ? ownerId : undefined,
      scope: "ministry",
    }),
    // A team has no roster, so `null` here asks the admin-only question.
    callerCanEditMinistryOkrs(supabase, user.id, isTeam ? null : ownerId),
    isTeam ? Promise.resolve({ cluster: null, leaders: [] as string[] }) : loadDeptContext(supabase, ownerId),
  ]);

  const objectives = (objectivesRes.data ?? []) as OkrObjective[];

  // Past cycles are a record, not a workspace. Only the current one is
  // editable, so a leader cannot quietly rewrite last year's result.
  const canEdit = canEditOwner && cycle.is_current;

  return (
    <DeptOkrs
      // A new cycle is a new board: fresh open objectives, filter and search.
      key={cycle.id}
      dept={{ name: owner.name, kind: isTeam ? "team" : "ministry", cluster: context.cluster, leaders: context.leaders }}
      cycle={cycle}
      cycles={cycles}
      objectives={objectives}
      canEdit={canEdit}
      canEditOwner={canEditOwner}
      ministryId={isTeam ? null : ownerId}
      teamId={isTeam ? ownerId : null}
      loadError={Boolean(objectivesRes.error)}
      nowIso={new Date().toISOString()}
    />
  );
}
