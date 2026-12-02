import type { Metadata } from "next";
import { TeamFeedbackPanel } from "@/components/missio/volunteers/team-feedback/team-feedback-panel";
import { VolunteersPage } from "@/components/missio/volunteers/volunteers-page";
import { canSeeTeamFeedback } from "@/lib/missio/volunteers/team-feedback/page-data";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Volunteers · Missio" },
};

export default async function MissioVolunteersPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const { tab } = await searchParams;
  // No tab when Sunday feedback is off or the caller isn't a Missio pastor: the page is unchanged.
  const teamFeedback = (await canSeeTeamFeedback()) ? <TeamFeedbackPanel /> : null;
  return <VolunteersPage teamFeedback={teamFeedback} initialTab={tab === "feedback" ? "feedback" : "signups"} />;
}
