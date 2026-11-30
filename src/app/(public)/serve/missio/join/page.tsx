import type { Metadata } from "next";
import { JoinStatus, PublicJoinForm } from "@/components/missio/serve-join/public-form";
import { adminClient, loadJoinForm } from "@/lib/missio/serve-join/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Serve · Missio" },
  description: "Tell us how you can serve at Missio.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

function teamFromSearch(searchParams: { team?: string | string[] }): string | null {
  const raw = searchParams.team;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value ?? null;
}

export default async function ServeJoinPage({
  searchParams,
}: {
  searchParams: Promise<{ team?: string | string[] }>;
}) {
  const preselectedTeamId = teamFromSearch(await searchParams);
  try {
    const result = await loadJoinForm(adminClient(), null);
    if (!result.ok) return <JoinStatus state={result.code === "opening_soon" ? "opening" : "unavailable"} />;
    return <PublicJoinForm view={result.body} token={null} endpoint="/api/serve/missio/join" preselectedTeamId={preselectedTeamId} />;
  } catch (error) {
    console.error("[serve/missio/join]", error instanceof Error ? error.message : "lookup failed");
    return <JoinStatus state="unavailable" />;
  }
}
