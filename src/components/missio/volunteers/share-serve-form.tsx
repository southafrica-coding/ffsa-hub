"use client";

import { useEffect, useState } from "react";
import { shareQrFilename, shareQrPngDataUrl } from "@/components/share/share-qr-png";
import { SERVE_JOIN_PUBLIC_URL } from "@/lib/missio/serve-join/constants";
import styles from "./volunteers-page.module.css";

const DISPLAY_URL = "ffsahub.com/serve/missio/join";
const SHARE_TEXT = `I’d like to serve at Missio.\n${SERVE_JOIN_PUBLIC_URL}`;

export function ShareServeForm() {
  const [copied, setCopied] = useState(false);
  const [qr, setQr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    shareQrPngDataUrl(SERVE_JOIN_PUBLIC_URL)
      .then((url) => {
        if (!cancelled) setQr(url);
      })
      .catch(() => {
        if (!cancelled) setQr(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function copyLink() {
    setNotice(null);
    try {
      await navigator.clipboard.writeText(SERVE_JOIN_PUBLIC_URL);
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = SERVE_JOIN_PUBLIC_URL;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {
        setNotice("Copy didn’t work here. Select the link and copy it by hand.");
        return;
      }
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  async function downloadQr() {
    setNotice(null);
    setDownloading(true);
    try {
      const dataUrl = qr ?? (await shareQrPngDataUrl(SERVE_JOIN_PUBLIC_URL));
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = shareQrFilename("missio-serve-form");
      a.click();
    } catch {
      setNotice("Couldn't build the QR image.");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <section className={styles.share} aria-labelledby="share-form-heading">
      <div className={styles.shareCopy}>
        <h2 id="share-form-heading">Share the serve form</h2>
        <p>Send this to anyone who wants to serve at Missio.</p>
        <div className={styles.pill}>
          <code data-testid="serve-form-url">{DISPLAY_URL}</code>
          <button type="button" onClick={() => void copyLink()} data-testid="copy-serve-form-link">
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <div className={styles.shareActions}>
          <button type="button" className={styles.ghost} onClick={() => void downloadQr()} disabled={downloading} data-testid="download-serve-form-qr">
            {downloading ? "Preparing QR…" : "Download QR"}
          </button>
          <a
            className={styles.ghost}
            href={`https://wa.me/?text=${encodeURIComponent(SHARE_TEXT)}`}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="share-serve-form-whatsapp"
          >
            Send on WhatsApp
          </a>
        </div>
        {notice ? (
          <p className={styles.notice} role="status">
            {notice}
          </p>
        ) : null}
      </div>
      {qr ? <img className={styles.qr} src={qr} alt="QR code for the Missio serve form" /> : <div className={styles.qrSlot} aria-hidden="true" />}
    </section>
  );
}
