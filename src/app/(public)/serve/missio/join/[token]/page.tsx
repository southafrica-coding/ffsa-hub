import type { Metadata } from "next";
import { headers } from "next/headers";
import { JoinStatus, PublicJoinForm } from "@/components/missio/serve-join/public-form";
import { serveJoinLimit } from "@/lib/missio/serve-join/limit";
import { adminClient, loadJoinForm } from "@/lib/missio/serve-join/service";
import { JOIN_TOKEN_PATTERN, hashJoinToken } from "@/lib/missio/serve-join/token";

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

export default async function ServeJoinTokenPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ team?: string | string[] }>;
}) {
  const { token } = await params;
  const preselectedTeamId = teamFromSearch(await searchParams);
  const headerList = await headers();
  const forwarded = new Headers();
  const forwardedFor = headerList.get("x-forwarded-for");
  const realIp = headerList.get("x-real-ip");
  if (forwardedFor) forwarded.set("x-forwarded-for", forwardedFor);
  if (realIp) forwarded.set("x-real-ip", realIp);
  const tokenHash = JOIN_TOKEN_PATTERN.test(token) ? hashJoinToken(token) : undefined;
  const limited = await serveJoinLimit(new Request("http://internal.local/serve/missio/join", { headers: forwarded }), "read", tokenHash);
  if (limited) return <JoinStatus state="limited" />;

  try {
    const result = await loadJoinForm(adminClient(), token);
    if (!result.ok) {
      if (result.code === "expired") return <JoinStatus state="expired" />;
      if (result.code === "used") return <JoinStatus state="used" />;
      if (result.code === "invalid_token") return <JoinStatus state="invalid" />;
      if (result.code === "opening_soon") return <JoinStatus state="opening" />;
      return <JoinStatus state="unavailable" />;
    }
    return <PublicJoinForm view={result.body} token={token} endpoint={`/api/serve/missio/join/${token}`} preselectedTeamId={preselectedTeamId} />;
  } catch (error) {
    console.error("[serve/missio/join/token]", error instanceof Error ? error.message : "lookup failed");
    return <JoinStatus state="unavailable" />;
  }
}
