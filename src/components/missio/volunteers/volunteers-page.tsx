"use client";

import Link from "next/link";
import content from "@/components/missio/content.module.css";
import { VolunteersBoard } from "@/components/missio/availability/volunteers-board";
import { ServeSignupsBoard } from "@/components/missio/serve-join/signups-board";
import type { VolunteersSnapshot } from "@/lib/missio/availability/service";
import type { SignupView } from "@/lib/missio/serve-join/types";
import type { SignupsInviteView } from "@/components/missio/serve-join/signups-board";
import { SUNDAYS_FORM_SETTINGS_HREF } from "@/components/missio/sundays-module/tabs-model";
import { SIGNUPS_LEDE } from "./team-feedback/copy";
import { ShareServeForm } from "./share-serve-form";
import styles from "./volunteers-page.module.css";

export function VolunteersPage({
  initialSignups = null,
  initialInvite = null,
  initialSeason = null,
  live = initialSignups == null,
  showSeason = true,
}: {
  initialSignups?: SignupView[] | null;
  initialInvite?: SignupsInviteView | null;
  initialSeason?: VolunteersSnapshot | null;
  live?: boolean;
  showSeason?: boolean;
}) {
  // Team feedback is its own Sundays tab (/missio/sundays/feedback); this page is Sign-ups only.
  return (
    <div className={`${content.page} ${content.reveal} ${styles.wrap}`} data-testid="volunteers-page">
      <header className={styles.head}>
        <div>
          <h1 className={styles.title}>Volunteers</h1>
          <p className={styles.lede}>{SIGNUPS_LEDE}</p>
        </div>
        <Link href={SUNDAYS_FORM_SETTINGS_HREF} className={styles.ghost} data-testid="form-settings-link">
          Form settings
        </Link>
      </header>
      <ShareServeForm />
      <ServeSignupsBoard initial={initialSignups} initialInvite={initialInvite} live={live} />
      {showSeason ? (
        <div className={styles.season}>
          <VolunteersBoard variant="season" live={live} initial={live ? null : initialSeason ?? emptySeason} />
        </div>
      ) : null}
    </div>
  );
}

const emptySeason: VolunteersSnapshot = {
  teams: [],
  requests: [],
  selectedRequestId: null,
  grid: [],
  unansweredPeople: 0,
};
