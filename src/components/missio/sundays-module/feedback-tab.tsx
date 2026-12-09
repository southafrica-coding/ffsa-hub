import type { ReactNode } from "react";
import { TAB_LEDE } from "@/components/missio/volunteers/team-feedback/copy";
import { OpenLinkCard } from "./open-link-card";
import type { OpenLinkView } from "./open-link";
import styles from "./sundays-module.module.css";

/** The Team feedback tab: the open-link card (when on), then the Team feedback panel. */
export function FeedbackTab({ openLink, panel }: { openLink: OpenLinkView | null; panel: ReactNode }) {
  return (
    <div className={styles.page} data-testid="sundays-feedback">
      <header className={styles.head}>
        <h1 className={styles.pageTitle}>Team feedback</h1>
        <p className={styles.lede}>{TAB_LEDE}</p>
      </header>
      {openLink ? <OpenLinkCard view={openLink} /> : null}
      {panel}
    </div>
  );
}
