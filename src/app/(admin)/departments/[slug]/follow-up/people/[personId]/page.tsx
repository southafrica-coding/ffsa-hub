import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isUuid, requireHulcFollowUp } from "@/components/departments/hulc/follow-up-gate";
import { PersonFlow } from "@/components/departments/hulc/person-flow";
import { isCaptainOrAbove } from "@/components/departments/hulc/roles";

// One person (GET people/:id). Field-only chrome: no department tab strip. Who may see what is
// Data's (hulc_person_access); a person this viewer can't see comes back 404 from the API and
// the screen says so. Only a boolean reaches the client; grants stay on the server.

export const metadata: Metadata = { title: "HULC · Person", manifest: "/hulc.webmanifest" };
export const dynamic = "force-dynamic";

export default async function HulcPersonPage({ params }: { params: Promise<{ slug: string; personId: string }> }) {
  const { slug, personId } = await params;
  const viewer = await requireHulcFollowUp(slug, `/departments/${slug}/follow-up/people/${encodeURIComponent(personId)}`);
  if (!isUuid(personId)) notFound();
  return <PersonFlow personId={personId} isCaptain={isCaptainOrAbove(viewer)} />;
}
