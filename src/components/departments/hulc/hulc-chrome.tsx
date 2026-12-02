"use client";

/**
 * Role-only chrome for people who are in the Hub only because of a HULC role.
 * Phone: a bottom tab bar from roles.ts tabSet (HULC + Me, or the student set).
 * Desktop: a black top bar with the same tabs. No department strip.
 * Staff (tabSet "staff") keep the Hub's own shell, so this renders only the children.
 *
 * NOT WIRED: the follow-up pages sit in the (admin) shell, which already has the Hub's
 * navigation; they only drop the department tab strip. Whether someone is a school student
 * (the student tab set) is not in the contract, so it is a separate prop.
 */
import type { ReactNode } from "react";
import type { HulcViewer } from "@/lib/hulc/contract";
import { CHROME, TAB_LABEL } from "./copy";
import { cx } from "./parts";
import { tabSet, tabsFor, type HulcTab } from "./roles";
import styles from "./hulc.module.css";

export interface HulcChromeProps {
  viewer: Pick<HulcViewer, "fieldOnly">;
  /** NOT IN CONTRACT YET. */
  isSchoolStudent?: boolean;
  /** Defaults to the HULC tab. */
  active?: HulcTab;
  variant?: "phone" | "desktop";
  onNavigate: (tab: HulcTab) => void;
  children: ReactNode;
}

export function HulcChrome({ viewer, isSchoolStudent = false, active = "hulc", variant = "phone", onNavigate, children }: HulcChromeProps) {
  const tabs = tabsFor(tabSet(viewer, isSchoolStudent));
  if (tabs.length === 0) return <>{children}</>;

  const tabButtons = tabs.map((tab) => (
    <button
      key={tab}
      type="button"
      className={cx(styles.tab, tab === active && styles.tabActive)}
      aria-current={tab === active ? "page" : undefined}
      data-tab={tab}
      onClick={() => onNavigate(tab)}
    >
      {TAB_LABEL[tab]}
    </button>
  ));

  if (variant === "desktop") {
    return (
      <div className={styles.chromeDesktop}>
        <nav className={styles.topNav} aria-label={CHROME.nav}>
          <span className={styles.topNavTitle}>{CHROME.desktopTitle}</span>
          <div className={styles.topNavLinks}>{tabButtons}</div>
        </nav>
        {children}
      </div>
    );
  }

  return (
    <div className={styles.chrome}>
      {children}
      <nav className={styles.tabBar} aria-label={CHROME.nav}>
        {tabButtons}
      </nav>
    </div>
  );
}
