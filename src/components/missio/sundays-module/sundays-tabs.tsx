"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SUNDAYS_TABS, activeSundaysTab, type SundaysTabKey } from "./tabs-model";
import styles from "./sundays-module.module.css";

/**
 * The in-module tab bar: a sticky, equal-width segmented control on a phone
 * and a pill bar on desktop. Links, not buttons: each tab is its own route.
 * Hidden on pages that aren't a tab (the team roster).
 */
export function SundaysTabs({ tabs, active }: { tabs: readonly SundaysTabKey[]; active?: SundaysTabKey | null }) {
  const pathname = usePathname() ?? "";
  const current = active === undefined ? activeSundaysTab(pathname) : active;
  if (current == null) return null;
  const shown = SUNDAYS_TABS.filter((tab) => tabs.includes(tab.key));
  return (
    <div className={styles.tabsWrap} data-testid="sundays-tabs">
      <nav className={styles.tabs} aria-label="Sundays">
        {shown.map((tab) => {
          const on = tab.key === current;
          return (
            <Link
              key={tab.key}
              href={tab.href}
              className={`${styles.tab} ${on ? styles.tabOn : ""}`}
              aria-current={on ? "page" : undefined}
              data-testid={`sundays-tab-${tab.key}`}
            >
              {tab.short === tab.label ? (
                tab.label
              ) : (
                <>
                  <span className={styles.labelFull}>{tab.label}</span>
                  <span className={styles.labelShort} aria-hidden="true">
                    {tab.short}
                  </span>
                </>
              )}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
