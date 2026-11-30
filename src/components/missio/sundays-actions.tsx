"use client";

import { useState } from "react";
import styles from "./sundays.module.css";

export function ShareJoinLink({ href, label = "Share join link" }: { href: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    const url = href.startsWith("http") ? href : `${window.location.origin}${href}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
    window.setTimeout(() => setCopied(false), 2500);
  }

  return (
    <>
      <button type="button" className={styles.btnGhost} onClick={() => void copy()}>
        {label}
      </button>
      {copied ? (
        <p className={styles.toast} role="status">
          Join link copied.
        </p>
      ) : null}
    </>
  );
}
