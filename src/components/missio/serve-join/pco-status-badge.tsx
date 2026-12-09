"use client";

import { useState } from "react";
import {
  PCO_BADGE_LABEL,
  PCO_INVITE_NOT_READY,
  pcoBadgeState,
  type PcoBadgePerson,
} from "@/lib/missio/serve-join/pco-status";
import styles from "./pco-status-badge.module.css";

export function PcoStatusBadge({
  person,
  copyUrl = null,
  resendEnabled = false,
  compact = false,
}: {
  person: PcoBadgePerson & { name?: string; pcoPersonName?: string | null };
  copyUrl?: string | null;
  resendEnabled?: boolean;
  compact?: boolean;
}) {
  const state = pcoBadgeState(person);
  const [notice, setNotice] = useState<string | null>(null);

  async function copyInvite() {
    if (!copyUrl) {
      setNotice(PCO_INVITE_NOT_READY);
      return;
    }
    try {
      await navigator.clipboard.writeText(copyUrl);
      setNotice("Invite link copied.");
    } catch {
      setNotice("Copy didn’t work here. Select the link and copy it by hand.");
    }
    window.setTimeout(() => setNotice(null), 2500);
  }

  return (
    <div className={styles.wrap} data-testid="pco-badge" data-state={state}>
      <span className={`${styles.badge} ${styles[state]}`}>
        {state === "in_pco" ? (
          <svg className={styles.check} viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="8" fill="currentColor" />
            <path d="M5 8.2 7 10.2 11.2 5.8" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          <span className={styles.dot} aria-hidden="true" />
        )}
        <span>
          {PCO_BADGE_LABEL[state]}
          {state === "in_pco" && person.pcoPersonName && person.pcoPersonName !== person.name
            ? ` · ${person.pcoPersonName}`
            : ""}
        </span>
      </span>
      {state === "needs_invite" && !compact ? (
        <span className={styles.actions}>
          <button
            type="button"
            className={styles.linkBtn}
            aria-label={person.name ? `Copy invite link for ${person.name}` : "Copy invite link"}
            onClick={() => void copyInvite()}
          >
            Copy invite link
          </button>
          {resendEnabled ? (
            <span className={styles.muted}>Resend isn’t available in this draft.</span>
          ) : null}
        </span>
      ) : null}
      {notice ? (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
