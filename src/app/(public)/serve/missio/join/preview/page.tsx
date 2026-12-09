import { notFound } from "next/navigation";
import { JoinConfirmation, JoinStatus, PublicJoinForm } from "@/components/missio/serve-join/public-form";
import { fixtureConfirmation, fixtureFormView } from "@/lib/missio/serve-join/fixtures";
import { serveJoinPreviewEnabled } from "@/lib/missio/serve-join/preview";

export const dynamic = "force-dynamic";

export default async function ServeJoinPreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; open?: string }>;
}) {
  if (!serveJoinPreviewEnabled()) notFound();
  const { state, open } = await searchParams;
  if (state === "expired") return <JoinStatus state="expired" />;
  if (state === "invalid") return <JoinStatus state="invalid" />;
  if (state === "used") return <JoinStatus state="used" />;
  if (state === "confirm") return <JoinConfirmation view={fixtureConfirmation()} />;
  return <PublicJoinForm view={fixtureFormView(open !== "1")} token={open === "1" ? null : "preview"} endpoint="/api/serve/missio/join" />;
}
