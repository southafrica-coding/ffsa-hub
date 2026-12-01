import type { Metadata } from "next";
import { missioShareMetadata } from "@/lib/og/missio-share";
import { CareForm } from "@/components/missio/care/care-form";

export const metadata: Metadata = missioShareMetadata({
  title: "How can we stand with you? · Missio",
  description: "Ask Missio for prayer, someone to talk to, or practical help.",
  referrer: "no-referrer",
});

export default function MissioCarePage() {
  return <CareForm />;
}
