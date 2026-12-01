import type { Metadata } from "next";
import { DEFAULT_OG_IMAGE } from "@/lib/og/defaults";

// The link preview says what this link IS. It deliberately names no
// person: a preview card renders in whatever chat the link was pasted
// into, so pulling the applicant's or recipient's name in here would
// leak them to everyone in the room.
export const metadata: Metadata = {
  title: "Ticket terms & conditions",
  description: "The terms that apply when you buy a ticket to a Fire & Fragrance South Africa event.",
  openGraph: {
    title: "Ticket terms & conditions",
    description: "The terms that apply when you buy a ticket to a Fire & Fragrance South Africa event.",
    type: "website",
    images: [DEFAULT_OG_IMAGE],
  },
};

import { Markdown } from "@/components/markdown";
import {
  PublicFormShell,
  PUBLIC_SHELL_TOKENS,
} from "@/components/public-form-shell";
import {
  TICKET_CONSENT_MARKDOWN,
  TICKET_CONSENT_VERSION,
} from "@/lib/ticketing/consent-terms";

const T = PUBLIC_SHELL_TOKENS;

// Full Ticket Purchase Terms & Consent Agreement. Linked from the
// required acceptance checkbox on every event storefront checkout. The
// text is a versioned code constant (src/lib/ticketing/consent-terms.ts)
// so it renders identically to the version recorded on each order.
export const dynamic = "force-static";

export default function TicketTermsPage() {
  return (
    <PublicFormShell
      eyebrow="Ticketing"
      heading="Ticket Purchase Terms & Consent Agreement"
      maxWidth={760}
    >
      <div style={{ color: T.text }}>
        <Markdown source={TICKET_CONSENT_MARKDOWN} />
      </div>
      <p
        style={{
          marginTop: 24,
          fontSize: 11,
          color: T.textDimmer,
          fontFamily: "ui-monospace, monospace",
        }}
      >
        Agreement version: {TICKET_CONSENT_VERSION}
      </p>
    </PublicFormShell>
  );
}
