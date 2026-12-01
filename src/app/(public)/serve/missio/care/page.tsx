import type { Metadata } from "next";
import { shareMetadata } from "@/lib/og/share-metadata";
import { CareForm } from "@/components/missio/care/care-form";

export const metadata: Metadata = shareMetadata(
  "How can we stand with you? · Missio",
  "Ask Missio for prayer, someone to talk to, or practical help.",
  { absolute: true, robots: { index: false, follow: false }, referrer: "no-referrer" },
);

export default function MissioCarePage() {
  return <CareForm />;
}
