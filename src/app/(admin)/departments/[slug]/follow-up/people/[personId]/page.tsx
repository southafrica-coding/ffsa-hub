import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AgreementGate } from "@/components/departments/hulc/agreement-gate";
import { isUuid, requireHulcFollowUpSession } from "@/components/departments/hulc/follow-up-gate";
import { HulcNoAccess } from "@/components/departments/hulc/no-access";
import { PersonFlow } from "@/components/departments/hulc/person-flow";
import { isCaptainOrAbove } from "@/components/departments/hulc/roles";
import { HulcSessionGuard } from "@/components/departments/hulc/session-guard";

// One person (GET people/:id). Field-only chrome: no department tab strip. Who may see what is
// Data's (hulc_person_access); a person this viewer can't see comes back 404 from the API and
// the screen says so. Only a boolean (and the user id) reaches the client; grants stay here.

export const metadata: Metadata = { title: "HULC · Person", manifest: "/hulc.webmanifest" };
export const dynamic = "force-dynamic";

export default async function HulcPersonPage({ params }: { params: Promise<{ slug: string; personId: string }> }) {
  const { slug, personId } = await params;
  const { viewer, userId, agreementRequired } = await requireHulcFollowUpSession(
    slug,
    `/departments/${slug}/follow-up/people/${encodeURIComponent(personId)}`
  );
  if (!viewer.canUseHulcFollowUp) return <HulcNoAccess userId={userId} />;
  if (!isUuid(personId)) notFound();
  return (
    <>
      <HulcSessionGuard userId={userId} canUseHulcFollowUp />
      <AgreementGate required={agreementRequired}>
        <PersonFlow personId={personId} isCaptain={isCaptainOrAbove(viewer)} userId={userId} />
      </AgreementGate>
    </>
  );
}
