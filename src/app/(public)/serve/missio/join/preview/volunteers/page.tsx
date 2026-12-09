import { notFound } from "next/navigation";
import { VolunteersPage } from "@/components/missio/volunteers/volunteers-page";
import { MissioPreviewShell } from "@/components/missio/volunteers/preview-shell";
import { pastorGridFixture } from "@/lib/missio/availability/fixtures";
import { fixtureSignups } from "@/lib/missio/serve-join/fixtures";
import { serveJoinPreviewEnabled } from "@/lib/missio/serve-join/preview";

export const dynamic = "force-dynamic";

export default async function VolunteersRedesignPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string }>;
}) {
  if (!serveJoinPreviewEnabled()) notFound();
  const { state } = await searchParams;
  const full = state !== "empty";
  return (
    <MissioPreviewShell>
      <VolunteersPage
        initialSignups={full ? fixtureSignups() : []}
        initialInvite={{ copyUrl: null, resendEnabled: false }}
        initialSeason={full ? pastorGridFixture() : null}
        live={false}
      />
    </MissioPreviewShell>
  );
}
