"use client";

import { usePathname } from "next/navigation";
import { useRef, type ReactNode } from "react";
import { SundaysTabs } from "./sundays-tabs";
import { sundaysPersistedTab, type SundaysTabKey } from "./tabs-model";
import styles from "./sundays-module.module.css";

/**
 * Path tabs unmount their pages, which used to drop Volunteers and Feedback
 * UI state (history paging, filters, in-flight boards). The layout stays
 * mounted, so this shell keeps those two panels alive and hides them when
 * another tab is showing. Form settings and the team roster are not cached.
 */
export function SundaysShell({ tabs, children }: { tabs: readonly SundaysTabKey[]; children: ReactNode }) {
  const pathname = usePathname() ?? "";
  const current = sundaysPersistedTab(pathname);
  const saved = useRef<Partial<Record<"volunteers" | "feedback", ReactNode>>>({});
  if (current && saved.current[current] == null) saved.current[current] = children;

  return (
    <>
      <SundaysTabs tabs={tabs} />
      {(["volunteers", "feedback"] as const).map((key) => {
        const node = saved.current[key];
        if (!node) return null;
        const on = key === current;
        return (
          <div
            key={key}
            className={styles.tabPanel}
            hidden={!on}
            data-testid={`sundays-panel-${key}`}
          >
            {node}
          </div>
        );
      })}
      {current == null ? children : null}
    </>
  );
}
