import type { Metadata } from "next";
import { connectShareMetadata } from "@/lib/og/missio-share";
import { ConnectForm } from "@/components/missio/connect/connect-form";
import { missioBody, missioDisplay } from "@/components/missio/fonts";

export const metadata: Metadata = connectShareMetadata();

export default function ConnectMissioPage() {
  return (
    <div data-missio-font="" className={`${missioBody.variable} ${missioDisplay.variable} ${missioBody.className}`}>
      <ConnectForm />
    </div>
  );
}
