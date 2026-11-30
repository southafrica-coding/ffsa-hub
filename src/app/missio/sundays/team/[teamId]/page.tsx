import type { Metadata } from "next";
import { MissioSundayTeam } from "@/components/missio/sundays-team";
import { loadMissioSundayTeamRoster } from "@/components/missio/sundays-data";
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
  if (!PCO_SUNDAYS_ENABLED) {
    return <MissioSundayTeam enabled={false} />;
  }

  const { teamId } = await params;
  const query = await searchParams;
  const planRaw = query.plan;
  const planId = Array.isArray(planRaw) ? planRaw[0] : planRaw;
  const result = await loadMissioSundayTeamRoster({ teamId, planId });

  if ("response" in result) {
    const status = result.response.status;
    if (status === 401 || status === 403) {
      return <MissioSundayTeam enabled accessDenied />;
    }
    return <MissioSundayTeam enabled roster={null} />;
  }

  return <MissioSundayTeam enabled roster={result.roster} />;
}
