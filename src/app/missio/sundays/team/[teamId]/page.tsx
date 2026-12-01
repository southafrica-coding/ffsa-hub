import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { MissioSundayTeam } from "@/components/missio/sundays-team";
import { loadMissioSundayTeamRoster } from "@/components/missio/sundays-data";
import { sundayTeamNotFound } from "@/components/missio/sundays-types";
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

  const { teamId } = await params;
  const query = await searchParams;
  const planRaw = query.plan;
  const planId = Array.isArray(planRaw) ? planRaw[0] : planRaw;
  const result = await loadMissioSundayTeamRoster({ teamId, planId });

  if ("response" in result) {
    if (result.response.status === 401) redirect("/login");
    return <MissioSundayTeam enabled accessDenied canViewContacts={false} />;
  }

  if (sundayTeamNotFound(true, result.roster.status)) notFound();

  // Loader success means an active pastor or team_leader, who may see contacts.
  return <MissioSundayTeam enabled roster={result.roster} canViewContacts />;
}
