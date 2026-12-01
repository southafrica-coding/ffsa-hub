import type { Metadata } from "next";
import { shareMetadata } from "@/lib/og/share-metadata";
import { ConnectForm } from "@/components/missio/connect/connect-form";
import { missioBody, missioDisplay } from "@/components/missio/fonts";

export const metadata: Metadata = shareMetadata(
  "Connect · Missio",
  "Tell us who you are and someone from Missio will say hi this week.",
  { absolute: true, robots: { index: false, follow: false } },
);

export default function ConnectMissioPage() {
  return (
    <div data-missio-font="" className={`${missioBody.variable} ${missioDisplay.variable} ${missioBody.className}`}>
      <ConnectForm />
    </div>
  );
}
