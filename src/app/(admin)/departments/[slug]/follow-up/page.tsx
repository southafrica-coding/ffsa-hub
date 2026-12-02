import type { Metadata } from "next";
import { AgreementGate } from "@/components/departments/hulc/agreement-gate";
import { FollowUpHome } from "@/components/departments/hulc/follow-up-home";
import { isUuid, requireHulcFollowUpSession } from "@/components/departments/hulc/follow-up-gate";
import { HulcNoAccess } from "@/components/departments/hulc/no-access";
import { canRunNights, canSeeInbox, canSeeReconnectRequests, isCaptainOrAbove } from "@/components/departments/hulc/roles";
import { HulcServiceWorker } from "@/components/departments/hulc/service-worker";
import { HulcSessionGuard } from "@/components/departments/hulc/session-guard";
import { HULC_FOLLOW_UP_SW_SCOPE } from "@/components/departments/hulc/sw";

// HULC Follow-up home. Field-only chrome: no department tab strip here.
// Only booleans (and the user id, for the phone's data binding) reach the client; grants stay
// on the server. Data comes from the HULC API (Backend), which checks everything again.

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
  const { viewer, userId, agreementRequired } = await requireHulcFollowUpSession(
    slug,
    `/departments/${slug}/follow-up${campusId ? `?campusId=${campusId}` : ""}`
  );
  if (!viewer.canUseHulcFollowUp) return <HulcNoAccess userId={userId} />;
  return (
    <>
      <HulcSessionGuard userId={userId} canUseHulcFollowUp />
      <AgreementGate required={agreementRequired}>
        <FollowUpHome
          showInbox={canSeeInbox(viewer)}
          showNights={canRunNights(viewer)}
          showTeam={isCaptainOrAbove(viewer)}
          showReconnect={canSeeReconnectRequests(viewer)}
          campusId={campusId}
        />
      </AgreementGate>
      <HulcServiceWorker scope={HULC_FOLLOW_UP_SW_SCOPE} />
    </>
  );
}
