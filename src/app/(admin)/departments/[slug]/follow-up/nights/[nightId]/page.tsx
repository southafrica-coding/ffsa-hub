import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AgreementGate } from "@/components/departments/hulc/agreement-gate";
import { isUuid, requireHulcFollowUpSession } from "@/components/departments/hulc/follow-up-gate";
import { HostNightFlow } from "@/components/departments/hulc/host-night-flow";
import { HulcNoAccess } from "@/components/departments/hulc/no-access";
import { HulcServiceWorker } from "@/components/departments/hulc/service-worker";
import { HulcSessionGuard } from "@/components/departments/hulc/session-guard";
import { HULC_FOLLOW_UP_SW_SCOPE } from "@/components/departments/hulc/sw";

// A host's night: counters, add a guest, gaps and close. Field-only chrome: no department
// tab strip. Whether this viewer may run the night is Backend's (hulc_can_run_night); a night
// they can't see comes back 404 from the API and the screen says so. The night's QR code
// (GET / POST connect-link) is drawn on the phone; its token stays in component state.

export const metadata: Metadata = { title: "HULC · Tonight", manifest: "/hulc.webmanifest" };
export const dynamic = "force-dynamic";

export default async function HulcNightPage({ params }: { params: Promise<{ slug: string; nightId: string }> }) {
  const { slug, nightId } = await params;
  const { viewer, userId, agreementRequired } = await requireHulcFollowUpSession(
    slug,
    `/departments/${slug}/follow-up/nights/${encodeURIComponent(nightId)}`
  );
  if (!viewer.canUseHulcFollowUp) return <HulcNoAccess userId={userId} />;
  if (!isUuid(nightId)) notFound();
  return (
    <>
      <HulcSessionGuard userId={userId} canUseHulcFollowUp />
      <AgreementGate required={agreementRequired}>
        <HostNightFlow nightId={nightId} userId={userId} />
      </AgreementGate>
      <HulcServiceWorker scope={HULC_FOLLOW_UP_SW_SCOPE} />
    </>
  );
}
