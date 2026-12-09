"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, MessageCircle } from "lucide-react";
import type { OpenLinkView } from "./open-link";
import styles from "./sundays-module.module.css";

type CopyState = "idle" | "copied" | "manual";

/**
 * Pastor-only card on the Team feedback tab: this Sunday's shareable feedback
 * link, with Copy (clipboard, then select-the-text fallback) and a WhatsApp share.
 */
export function OpenLinkCard({ view, clipboard }: { view: OpenLinkView; clipboard?: Pick<Clipboard, "writeText"> | null }) {
  const [copy, setCopy] = useState<CopyState>("idle");
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  function selectField() {
    const field = fieldRef.current;
    if (!field) return;
    field.focus();
    field.select();
    field.setSelectionRange(0, field.value.length);
  }

  async function onCopy() {
    const target = clipboard === undefined ? (typeof navigator !== "undefined" ? navigator.clipboard : null) : clipboard;
    try {
      if (!target?.writeText) throw new Error("no clipboard");
      await target.writeText(view.url);
      setCopy("copied");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopy("idle"), 2500);
    } catch {
      let copied = false;
      selectField();
      try {
        copied = typeof document !== "undefined" && typeof document.execCommand === "function" && document.execCommand("copy");
      } catch {
        copied = false;
      }
      setCopy(copied ? "copied" : "manual");
    }
  }

  return (
    <section className={styles.linkCard} aria-labelledby="sundays-open-link-title" data-testid="open-link-card">
      <p className={styles.eyebrow}>Open link · {view.sundayLabel}</p>
      <h2 id="sundays-open-link-title">Share this Sunday’s feedback link</h2>
      <p>Anyone on a team can open it and leave a note about {view.sundayLabel}. No sign-in needed.</p>
      <textarea
        ref={fieldRef}
        className={`${styles.linkField} ${styles.mono}`}
        value={view.url}
        readOnly
        rows={2}
        aria-label="Feedback link"
        onFocus={(event) => event.currentTarget.select()}
        data-testid="open-link-url"
      />
      <div className={styles.linkActs}>
        <button type="button" className={styles.btn} onClick={onCopy} data-testid="open-link-copy">
          {copy === "copied" ? <Check aria-hidden="true" size={16} /> : <Copy aria-hidden="true" size={16} />}
          {copy === "copied" ? "Copied" : "Copy link"}
        </button>
        <a
          className={styles.ghost}
          href={view.whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="open-link-whatsapp"
        >
          <MessageCircle aria-hidden="true" size={16} />
          Share on WhatsApp
        </a>
      </div>
      <p className={styles.copyNote} role="status" aria-live="polite" data-testid="open-link-copy-note">
        {copy === "manual" ? "Couldn’t copy. The link is selected: copy it from the box above." : ""}
      </p>
      <p className={styles.closes} data-testid="open-link-closes">
        Link closes {view.closesLabel}.
      </p>
    </section>
  );
}
