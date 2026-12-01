import type { Metadata } from "next";
import { joinShareMetadata } from "@/lib/og/missio-share";
import { JoinStatus, PublicJoinForm } from "@/components/missio/serve-join/public-form";
import { adminClient, loadJoinForm } from "@/lib/missio/serve-join/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = joinShareMetadata();

export default async function ServeJoinPage() {
  try {
    const result = await loadJoinForm(adminClient(), null);
    if (!result.ok) return <JoinStatus state={result.code === "opening_soon" ? "opening" : "unavailable"} />;
    return <PublicJoinForm view={result.body} token={null} endpoint="/api/serve/missio/join" />;
  } catch (error) {
    console.error("[serve/missio/join]", error instanceof Error ? error.message : "lookup failed");
    return <JoinStatus state="unavailable" />;
  }
}
