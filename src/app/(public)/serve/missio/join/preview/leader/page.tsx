import { notFound } from "next/navigation";
import { missioBody, missioDisplay } from "@/components/missio/fonts";
import { ServeSignupsBoard } from "@/components/missio/serve-join/signups-board";
import { fixtureSignups } from "@/lib/missio/serve-join/fixtures";
import { serveJoinPreviewEnabled } from "@/lib/missio/serve-join/preview";

export const dynamic = "force-dynamic";

export default function ServeJoinLeaderPreviewPage() {
  if (!serveJoinPreviewEnabled()) notFound();
  return (
    <div className={`theme-light ${missioBody.variable} ${missioDisplay.variable} ${missioBody.className}`} style={{ padding: "20px 16px 40px", background: "#f3f0e8", minHeight: "100vh" }}>
      <ServeSignupsBoard initial={fixtureSignups()} live={false} />
    </div>
  );
}
