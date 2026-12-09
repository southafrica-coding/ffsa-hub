import { notFound } from "next/navigation";
import { FormSettingsPage } from "@/components/missio/volunteers/form-settings";
import { MissioPreviewShell } from "@/components/missio/volunteers/preview-shell";
import { fixtureFormSettings } from "@/lib/missio/serve-join/fixtures";
import { serveJoinPreviewEnabled } from "@/lib/missio/serve-join/preview";

export const dynamic = "force-dynamic";

export default function FormSettingsPreviewPage() {
  if (!serveJoinPreviewEnabled()) notFound();
  return (
    <MissioPreviewShell>
      <FormSettingsPage initial={fixtureFormSettings()} live={false} />
    </MissioPreviewShell>
  );
}
