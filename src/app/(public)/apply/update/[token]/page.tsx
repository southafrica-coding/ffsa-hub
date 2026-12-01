import type { Metadata } from "next";
import { shareMetadata } from "@/lib/og/share-metadata";
import { UpdateApplicationClient } from "./update-application-form";

export const metadata: Metadata = shareMetadata(
  "Update your application",
  "Update the answers on your application.",
  { robots: { index: false, follow: false }, referrer: "no-referrer" },
);

export default async function UpdateApplicationPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <UpdateApplicationClient token={token} />;
}
