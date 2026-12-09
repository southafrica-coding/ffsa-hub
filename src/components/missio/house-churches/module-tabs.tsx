"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isMissioPastor } from "../access";
import { useMissioViewer } from "../viewer";
import styles from "./module-tabs.module.css";

function pathOf(pathname: string): string {
  return pathname.split("?")[0]?.split("#")[0] ?? "";
}

/** True on the houses list itself (not the feedback or form tabs). */
export function isHouseChurchesListPath(pathname: string): boolean {
  const path = pathOf(pathname);
  return path === "/missio/house-churches" || path === "/missio/house-churches/";
}

export function isWeeklyFeedbackPath(pathname: string): boolean {
  const path = pathOf(pathname);
  return path === "/missio/house-churches/feedback" || path.startsWith("/missio/house-churches/feedback/");
}

export function isFeedbackFormPath(pathname: string): boolean {
  const path = pathOf(pathname);
  return path === "/missio/house-churches/form" || path.startsWith("/missio/house-churches/form/");
}

/**
 * Houses | Weekly feedback | Feedback form (pastors only).
 * The Missio sidebar no longer has a separate Feedback form item.
 */
export function HouseModuleTabs() {
  const pathname = usePathname() ?? "";
  const me = useMissioViewer();
  const pastor = me ? isMissioPastor(me) : false;
  const items = [
    { href: "/missio/house-churches", label: "Houses", on: isHouseChurchesListPath(pathname), testid: "houses" },
    { href: "/missio/house-churches/feedback", label: "Weekly feedback", on: isWeeklyFeedbackPath(pathname), testid: "feedback" },
    ...(pastor
      ? [{ href: "/missio/house-churches/form", label: "Feedback form", on: isFeedbackFormPath(pathname), testid: "form" }]
      : []),
  ];

  return (
    <nav className={styles.tabs} aria-label="House churches" data-testid="house-module-tabs">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className={`${styles.tab} ${item.on ? styles.on : ""}`}
          aria-current={item.on ? "page" : undefined}
          data-testid={`house-module-tab-${item.testid}`}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
