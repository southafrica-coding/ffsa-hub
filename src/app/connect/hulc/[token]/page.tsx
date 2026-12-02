import type { Metadata, Viewport } from "next";
import { ConnectFlow } from "@/components/departments/hulc/connect-flow";
import { isConnectToken } from "@/components/departments/hulc/connect-token";
import { HulcServiceWorker } from "@/components/departments/hulc/service-worker";
import { HULC_CONNECT_SW_SCOPE } from "@/components/departments/hulc/sw";

// Public HULC connect card (middleware lets /connect/hulc through with no session).
// The token is the credential; it is only checked for shape here. Whether it is live is
// Backend's call on submit (404 card_closed), so a stale QR shows the closed state then.
//
// TODO(contract gap): there is no endpoint that names the campus or night for a token, so the
// header is neutral ("HULC · Groot Universities", "Welcome!") and there is no campus picker
// (campusId is left out; the server uses the token's campus).

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "HULC · Welcome",
  manifest: "/hulc.webmanifest",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export const viewport: Viewport = {
  themeColor: "#0A0A0A",
};

export default async function HulcConnectPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const valid = isConnectToken(token) ? token : null;
  return (
    <div className="theme-light">
      <ConnectFlow token={valid} />
      {valid ? <HulcServiceWorker scope={HULC_CONNECT_SW_SCOPE} /> : null}
    </div>
  );
}
