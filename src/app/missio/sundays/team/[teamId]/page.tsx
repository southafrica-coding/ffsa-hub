import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { MissioSundayTeam } from "@/components/missio/sundays-team";
import { loadMissioSundayTeamRoster } from "@/components/missio/sundays-data";
import { sundayTeamNotFound } from "@/components/missio/sundays-types";
import { loginRedirectHref } from "@/components/missio/sundays-module/login-redirect";
import { isPcoSundaysEnabled } from "@/lib/missio/serve-join/flags";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Team · Sundays · Missio" },
};

/**
 * Roster page. The loader is the gate — do not also check canAccessMissio or
 * canAccessMissioSundays, which would let coaches and house church leaders in.
 * Pastors and team leaders get the roster; 401 goes to sign-in; 403 (other
 * roles, deactivated accounts) is the calm no-access state; flag-off and
 * not_found stay a 404.
 */
export default async function MissioSundayTeamPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamId: string }>;
  searchParams: Promise<{ plan?: string | string[] }>;
}) {
  if (sundayTeamNotFound(isPcoSundaysEnabled())) notFound();

  const { teamId } = await params;
  const query = await searchParams;
  const planRaw = query.plan;
  const planId = Array.isArray(planRaw) ? planRaw[0] : planRaw;
  const result = await loadMissioSundayTeamRoster({ teamId, planId });

  if ("response" in result) {
    if (result.response.status === 401) redirect(loginRedirectHref(`/missio/sundays/team/${teamId}`, query));
    return <MissioSundayTeam enabled accessDenied canViewContacts={false} />;
  }

  if (sundayTeamNotFound(true, result.roster.status)) notFound();

  // Loader success means an active pastor or team_leader, who may see contacts.
  return <MissioSundayTeam enabled roster={result.roster} canViewContacts />;
}
