"use client";

/**
 * The night's QR code for the host screen.
 *
 *   GET  nights/:id/connect-link              { link | null }
 *   POST nights/:id/connect-link   (no body)  201 { link }: make one when there is none
 *   POST nights/:id/connect-link {rotate}     201 { link }: captains / national / FFSA admins only
 *
 * The link's token IS the credential. It lives in this component's state only: it is never
 * logged, stored, cached (the service worker never caches /api/) or put in the page URL, and
 * hiding the code drops it. The QR is drawn on the phone (qr.ts) as inline SVG with a quiet zone.
 * 409 night_closed has its own plain copy.
 */
import { useMemo, useState } from "react";
import type { HulcConnectLink } from "@/lib/hulc/contract";
import type { HulcApi } from "./api";
import { COMMON, HOST } from "./copy";
import type { HulcUiCode } from "./errors";
import { ErrorBanner, Sheet, cx } from "./parts";
import { encodeQr, qrSvgPath, qrViewBoxSize } from "./qr";
import styles from "./hulc.module.css";

type Api = Pick<HulcApi, "getConnectLink" | "createConnectLink">;

/** The QR as inline SVG: black modules on white, at least 240 px wide, full width of the screen. */
export function QrSvg({ text, label }: { text: string; label: string }) {
  const drawn = useMemo(() => {
    try {
      const matrix = encodeQr(text);
      return { path: qrSvgPath(matrix), side: qrViewBoxSize(matrix) };
    } catch {
      return null;
    }
  }, [text]);
  if (!drawn) return null;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${drawn.side} ${drawn.side}`}
      shapeRendering="crispEdges"
      data-testid="qr-svg"
      style={{ display: "block", width: "100%", minWidth: 240, maxWidth: 480, height: "auto", background: "#FFFFFF" }}
    >
      <rect width={drawn.side} height={drawn.side} fill="#FFFFFF" />
      <path d={drawn.path} fill="#0A0A0A" />
    </svg>
  );
}

function linkErrorCode(code: HulcUiCode): HulcUiCode {
  return code === "night_closed" ? "link_night_closed" : code;
}

export interface HostQrProps {
  nightId: string;
  /** Captain / national / FFSA admin on this night's campus (from GET campuses: can.assign). */
  canRotate: boolean;
  api: Api;
}

export function HostQr({ nightId, canRotate, api }: HostQrProps) {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState<HulcConnectLink | null>(null);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorCode, setErrorCode] = useState<HulcUiCode | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  async function show() {
    setOpen(true);
    setBusy(true);
    setErrorCode(null);
    setNotice(null);
    const result = await api.getConnectLink(nightId);
    setBusy(false);
    setChecked(true);
    if (result.ok) setLink(result.data);
    else setErrorCode(linkErrorCode(result.code));
  }

  function hide() {
    // The token goes with the code.
    setOpen(false);
    setLink(null);
    setChecked(false);
    setErrorCode(null);
    setNotice(null);
  }

  async function make(rotate: boolean) {
    setBusy(true);
    setErrorCode(null);
    setNotice(null);
    const result = await api.createConnectLink(nightId, rotate ? { rotate: true } : {});
    setBusy(false);
    setConfirming(false);
    if (result.ok) {
      setLink(result.data);
      if (rotate) setNotice(HOST.rotated);
    } else setErrorCode(linkErrorCode(result.code));
  }

  if (!open) {
    return (
      <button type="button" className={styles.secondary} onClick={() => void show()} data-testid="show-qr">
        {HOST.showQr}
      </button>
    );
  }

  return (
    <section className={cx(styles.panel, styles.stackTight)} aria-labelledby="hulc-qr" data-testid="host-qr">
      <h2 id="hulc-qr" className={styles.sectionTitle}>
        {HOST.qrTitle}
      </h2>
      {busy && !link ? (
        <p className={styles.visuallyHidden} role="status">
          {COMMON.loading}
        </p>
      ) : null}
      {link ? <QrSvg text={link.url} label={HOST.qrAlt} /> : null}
      {checked && !link && !errorCode ? (
        <>
          <p className={styles.muted}>{HOST.qrNone}</p>
          <button type="button" className={styles.primary} disabled={busy} onClick={() => void make(false)} data-testid="get-link">
            {busy ? HOST.gettingLink : HOST.getLink}
          </button>
        </>
      ) : null}
      {notice ? (
        <p className={cx(styles.banner, styles.bannerGood)} role="status">
          {notice}
        </p>
      ) : null}
      {errorCode ? <ErrorBanner code={errorCode} /> : null}
      {link && canRotate ? (
        <button type="button" className={cx(styles.secondary, styles.small)} disabled={busy} onClick={() => setConfirming(true)} data-testid="rotate-link">
          {HOST.rotate}
        </button>
      ) : null}
      <button type="button" className={styles.link} onClick={hide}>
        {HOST.hideQr}
      </button>

      {confirming ? (
        <Sheet title={HOST.rotateTitle} onClose={() => setConfirming(false)}>
          <div className={styles.stackTight}>
            <p className={styles.muted}>{HOST.rotateBody}</p>
            <button type="button" className={styles.primary} disabled={busy} onClick={() => void make(true)} data-testid="rotate-confirm">
              {HOST.rotateConfirm}
            </button>
            <button type="button" className={styles.secondary} onClick={() => setConfirming(false)}>
              {COMMON.cancel}
            </button>
          </div>
        </Sheet>
      ) : null}
    </section>
  );
}
