"use client";

import Link from "next/link";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import content from "@/components/missio/content.module.css";
import { VolunteersBoard } from "@/components/missio/availability/volunteers-board";
import { ServeSignupsBoard } from "@/components/missio/serve-join/signups-board";
import type { VolunteersSnapshot } from "@/lib/missio/availability/service";
import type { SignupView } from "@/lib/missio/serve-join/types";
import type { SignupsInviteView } from "@/components/missio/serve-join/signups-board";
import { SIGNUPS_LEDE, TAB_LEDE } from "./team-feedback/copy";
import { ShareServeForm } from "./share-serve-form";
import styles from "./volunteers-page.module.css";

export type VolunteersTab = "signups" | "feedback";

export function VolunteersPage({
  initialSignups = null,
  initialInvite = null,
  initialSeason = null,
  live = initialSignups == null,
  showSeason = true,
  teamFeedback = null,
  initialTab = "signups",
}: {
  initialSignups?: SignupView[] | null;
  initialInvite?: SignupsInviteView | null;
  initialSeason?: VolunteersSnapshot | null;
  live?: boolean;
  showSeason?: boolean;
  /**
   * The Team feedback panel (<TeamFeedbackPanel />, self-contained). This page only
   * hosts the tab. Null hides the tabs (flag off or not a Missio pastor).
   */
  teamFeedback?: ReactNode;
  initialTab?: VolunteersTab;
}) {
  const [tab, setTab] = useState<VolunteersTab>(teamFeedback != null ? initialTab : "signups");
  const baseId = useId();
  const signupsTabRef = useRef<HTMLButtonElement>(null);
  const feedbackTabRef = useRef<HTMLButtonElement>(null);

  const signups = (
    <>
      <ShareServeForm />
      <ServeSignupsBoard initial={initialSignups} initialInvite={initialInvite} live={live} />
      {showSeason ? (
        <div className={styles.season}>
          <VolunteersBoard variant="season" live={live} initial={live ? null : initialSeason ?? emptySeason} />
        </div>
      ) : null}
    </>
  );

  function choose(next: VolunteersTab) {
    setTab(next);
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (next === "feedback") url.searchParams.set("tab", "feedback");
    else url.searchParams.delete("tab");
    window.history.replaceState(window.history.state, "", url.toString());
  }

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const next: VolunteersTab =
      event.key === "Home" ? "signups" : event.key === "End" ? "feedback" : tab === "signups" ? "feedback" : "signups";
    choose(next);
    (next === "signups" ? signupsTabRef : feedbackTabRef).current?.focus();
  }

  const lede = teamFeedback != null && tab === "feedback" ? TAB_LEDE : SIGNUPS_LEDE;

  return (
    <div className={`${content.page} ${content.reveal} ${styles.wrap}`} data-testid="volunteers-page">
      <header className={styles.head}>
        <div>
          <h1 className={styles.title}>Volunteers</h1>
          <p className={styles.lede}>{lede}</p>
        </div>
        <Link href="/missio/volunteers/form" className={styles.ghost} data-testid="form-settings-link">
          Form settings
        </Link>
      </header>
      {teamFeedback != null ? (
        <>
          <div className={styles.tabs} role="tablist" aria-label="Volunteers sections">
            <button
              ref={signupsTabRef}
              type="button"
              role="tab"
              id={`${baseId}-tab-signups`}
              aria-controls={`${baseId}-panel-signups`}
              aria-selected={tab === "signups"}
              tabIndex={tab === "signups" ? 0 : -1}
              className={styles.tab}
              onClick={() => choose("signups")}
              onKeyDown={onTabKey}
              data-testid="volunteers-tab-signups"
            >
              Sign-ups
            </button>
            <button
              ref={feedbackTabRef}
              type="button"
              role="tab"
              id={`${baseId}-tab-feedback`}
              aria-controls={`${baseId}-panel-feedback`}
              aria-selected={tab === "feedback"}
              tabIndex={tab === "feedback" ? 0 : -1}
              className={styles.tab}
              onClick={() => choose("feedback")}
              onKeyDown={onTabKey}
              data-testid="volunteers-tab-feedback"
            >
              Team feedback
            </button>
          </div>
          <div
            role="tabpanel"
            id={`${baseId}-panel-signups`}
            aria-labelledby={`${baseId}-tab-signups`}
            hidden={tab !== "signups"}
          >
            {tab === "signups" ? signups : null}
          </div>
          <div
            role="tabpanel"
            id={`${baseId}-panel-feedback`}
            aria-labelledby={`${baseId}-tab-feedback`}
            hidden={tab !== "feedback"}
          >
            {tab === "feedback" ? teamFeedback : null}
          </div>
        </>
      ) : (
        signups
      )}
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
