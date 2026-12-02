import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isUuid, requireHulcFollowUp } from "@/components/departments/hulc/follow-up-gate";
import { isCaptainOrAbove } from "@/components/departments/hulc/roles";
import { TeamFlow } from "@/components/departments/hulc/team-flow";

// Team and invites (GET / POST roles, POST roles/:id/revoke). Captains, national admins and FFSA
// admins only; Backend checks the campus again on every call. Field-only chrome.

export const metadata: Metadata = { title: "HULC · Team", manifest: "/hulc.webmanifest" };
export const dynamic = "force-dynamic";

export default async function HulcTeamPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const search = await searchParams;
  const campusId = isUuid(search.campusId) ? search.campusId : null;
  const viewer = await requireHulcFollowUp(slug, `/departments/${slug}/follow-up/team${campusId ? `?campusId=${campusId}` : ""}`);
  if (!isCaptainOrAbove(viewer)) notFound();
  return <TeamFlow campusId={campusId} />;
}
