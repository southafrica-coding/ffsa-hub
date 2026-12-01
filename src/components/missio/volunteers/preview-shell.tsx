import { missioBody, missioDisplay, missioMono } from "@/components/missio/fonts";
import type { ReactNode } from "react";
import styles from "./preview-shell.module.css";

const NAV = [
  "Home",
  "People",
  "Houses",
  "Next leaders",
  "Follow-up",
  "Care",
  "Sundays",
  "Volunteers",
  "Finance",
  "WhatsApp",
];

export function MissioPreviewShell({ children }: { children: ReactNode }) {
  return (
    <div
      className={`theme-light ${missioBody.variable} ${missioDisplay.variable} ${missioMono.variable} ${missioBody.className} ${styles.shell}`}
      data-testid="missio-preview-shell"
    >
      <aside className={styles.side}>
        <img src="/brands/missio/missio-wordmark-paper.png" alt="Missio" className={styles.wordmark} />
        <nav className={styles.nav} aria-label="Missio">
          {NAV.map((label) => (
            <span key={label} className={label === "Volunteers" ? styles.navOn : styles.navLink}>
              {label}
            </span>
          ))}
        </nav>
      </aside>
      <header className={styles.top}>
        <span className={styles.menu} aria-hidden="true">
          ☰
        </span>
        <img src="/brands/missio/missio-wordmark.png" alt="Missio" className={styles.topMark} />
      </header>
      <main className={styles.main}>{children}</main>
    </div>
  );
}
