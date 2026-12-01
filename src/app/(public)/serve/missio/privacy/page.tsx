import type { CSSProperties } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { shareMetadata } from "@/lib/og/share-metadata";
import { missioSkinVars } from "@/components/missio/access";
import { missioBody, missioDisplay } from "@/components/missio/fonts";
import { MissioPublicMark } from "@/components/missio/public-mark";
import styles from "@/components/missio/serve-join/public-form.module.css";
import { SERVE_JOIN_HUB_PRIVACY_HREF } from "@/lib/missio/serve-join/consent";

export const dynamic = "force-dynamic";

export const metadata: Metadata = shareMetadata(
  "Your details · Missio",
  "How Missio uses the details you send on the serve sign-up form.",
  { absolute: true, robots: { index: false, follow: false }, referrer: "no-referrer" },
);

const skin = missioSkinVars() as CSSProperties;

export default function ServeJoinPrivacyPage() {
  return (
    <div className={`${styles.page} ${missioBody.variable} ${missioDisplay.variable} ${missioBody.className}`} style={skin}>
      <div className={styles.column}>
        <MissioPublicMark />
        <h1 className={styles.title}>Your details</h1>
        <p className={styles.lede}>
          This page is about the serve sign-up form at Missio. It sits alongside the{" "}
          <Link href={SERVE_JOIN_HUB_PRIVACY_HREF}>Freedom Family South Africa privacy notice</Link>.
        </p>
        <p className={styles.lede}>
          Missio collects the details you send on this form so we can arrange serving — your name,
          WhatsApp number, email, the teams you pick, when you can help, and, when you add a child,
          their name and age band. We keep those details on the Hub for pastors who arrange serving.
          We do not sell them.
        </p>
        <p className={styles.lede}>
          When Planning Center lookup is switched on, we may look up a profile so a pastor can attach
          your response. The confirmation page will not tell you whether an account was found.
        </p>
        <p className={styles.lede}>
          You can ask us to update or remove these details by messaging Missio on WhatsApp, or by
          writing to your pastor.
        </p>
        <p className={styles.lede}>
          <Link href="/serve/missio/join">Back to the serve form</Link>
        </p>
      </div>
    </div>
  );
}
