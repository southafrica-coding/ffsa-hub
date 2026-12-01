import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MissioSundayTeam } from "@/components/missio/sundays-team";
import { loadMissioSundayTeamRoster, MISSIO_SUNDAYS_ROLES } from "@/components/missio/sundays-data";
import { canViewMissioContacts, sundayTeamNotFound } from "@/components/missio/sundays-types";
import { MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";
import { PCO_SUNDAYS_ENABLED } from "@/lib/missio/serve-join/flags";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Team · Sundays · Missio" },
};

export default async function MissioSundayTeamPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamId: string }>;
  searchParams: Promise<{ plan?: string | string[] }>;
}) {
  if (sundayTeamNotFound(PCO_SUNDAYS_ENABLED)) notFound();

  const access = await requireOrgRole(MISSIO_SLUG, MISSIO_SUNDAYS_ROLES);
  if ("response" in access) {
    return <MissioSundayTeam enabled accessDenied canViewContacts={false} />;
  }

  const { teamId } = await params;
  const query = await searchParams;
  const planRaw = query.plan;
  const planId = Array.isArray(planRaw) ? planRaw[0] : planRaw;
  const result = await loadMissioSundayTeamRoster({ teamId, planId });

  if ("response" in result) {
    return <MissioSundayTeam enabled accessDenied canViewContacts={false} />;
  }

  if (sundayTeamNotFound(true, result.roster.status)) notFound();

  return (
    <MissioSundayTeam
      enabled
      roster={result.roster}
      canViewContacts={canViewMissioContacts(access.roles)}
    />
  );
}
