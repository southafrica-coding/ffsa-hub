import type { Metadata } from "next";
import { FollowUpHome } from "@/components/departments/hulc/follow-up-home";
import { isUuid, requireHulcFollowUp } from "@/components/departments/hulc/follow-up-gate";
import { canRunNights, canSeeInbox, isCaptainOrAbove } from "@/components/departments/hulc/roles";
import { HulcServiceWorker } from "@/components/departments/hulc/service-worker";
import { HULC_FOLLOW_UP_SW_SCOPE } from "@/components/departments/hulc/sw";

// HULC Follow-up home. Field-only chrome: no department tab strip here.
// Only booleans reach the client; grants stay on the server. Data comes from the HULC API
// (Backend), which checks everything again.

export const metadata: Metadata = { title: "HULC Follow-up", manifest: "/hulc.webmanifest" };
export const dynamic = "force-dynamic";

export default async function HulcFollowUpPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const search = await searchParams;
  const campusId = isUuid(search.campusId) ? search.campusId : null;
  const viewer = await requireHulcFollowUp(
    slug,
    `/departments/${slug}/follow-up${campusId ? `?campusId=${campusId}` : ""}`
  );
  return (
    <>
      <FollowUpHome
        showInbox={canSeeInbox(viewer)}
        showNights={canRunNights(viewer)}
        showTeam={isCaptainOrAbove(viewer)}
        campusId={campusId}
      />
      <HulcServiceWorker scope={HULC_FOLLOW_UP_SW_SCOPE} />
    </>
  );
}
