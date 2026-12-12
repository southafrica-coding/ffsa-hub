import type { Metadata, Viewport } from "next";
import { HULC_TURNSTILE_SITE_KEY_ENV } from "@/lib/hulc/contract";
import { HulcCardDeviceCheck } from "@/components/departments/hulc/card-device-check";
import { ConnectFlow } from "@/components/departments/hulc/connect-flow";
import { isConnectToken } from "@/components/departments/hulc/connect-token";
import { HulcServiceWorker } from "@/components/departments/hulc/service-worker";
import { HULC_CONNECT_SW_SCOPE } from "@/components/departments/hulc/sw";

// Public HULC connect card (middleware lets /connect/hulc through with no session).
// The token is the credential; it is only checked for shape here. Whether it is live is
// Backend's call: the card's client side asks GET /api/hulc/connect?token= for the header
// (campus and night names; 404 card_closed shows the closed state) and POSTs the card.
// The token is never logged or stored (the card's offline queue keeps only a hash of it).

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "HULC · Welcome",
  // No manifest: the card is a one-off page, not something to install.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export const viewport: Viewport = {
  themeColor: "#0A0A0A",
};

/**
 * Turnstile's PUBLIC site key, read here on the server (by name, at request time) and passed
 * down as a prop; client code never reads env. Missing or blank: the card shows its closed
 * state (the same copy as card_closed) and no Turnstile script is loaded.
 */
function turnstileSiteKey(): string | null {
  const key = process.env[HULC_TURNSTILE_SITE_KEY_ENV];
  return key && key.trim() ? key.trim() : null;
}

export default async function HulcConnectPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const valid = isConnectToken(token) ? token : null;
  return (
    <div className="theme-light">
      {/* A host's HULC data on this phone is cleared here; the card's own queue is kept. */}
      <HulcCardDeviceCheck />
      <ConnectFlow token={valid} siteKey={turnstileSiteKey()} />
      {valid ? <HulcServiceWorker scope={HULC_CONNECT_SW_SCOPE} /> : null}
    </div>
  );
}
