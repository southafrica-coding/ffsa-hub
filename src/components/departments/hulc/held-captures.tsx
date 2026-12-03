"use client";

/**
 * Held answers on a night (Data's D4b), for the captain of the night's campus, national admins
 * and FFSA admins only. Hidden for everyone else: it is only mounted when GET campuses says
 * can.assign for the night's campus, and a 403 hides it too.
 *
 *   GET  nights/:id/held-captures                       { held: HulcHeldCapture[] }
 *   POST nights/:id/held-captures/:captureId/attach     { reason } -> { attached: true }
 *
 * Rows are keyed by captureId and never link to a person. The prayer need is behind a tap
 * ("Show prayer need") and lives in React state only: never stored, cached or sent anywhere.
 * Attach needs a reason (checked here). 409 use_confirm_reconnect points to the inbox's
 * Confirm; 409 opt_out_locked, 400 minor_not_allowed and 403 have plain copy. A 404 on attach
 * closes the sheet, shows "This one is no longer available." on that row and refreshes the list.
 */
import Link from "next/link";
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { HULC_FOLLOW_UP_HREF, type HulcHeldCapture } from "@/lib/hulc/contract";
import type { HulcApi } from "./api";
import { COMMON, HOST, SOURCE_LABEL, TONIGHT_LABEL_THEY } from "./copy";
import { HULC_REASON_MAX, reasonFieldError, reasonServerCode } from "./connect-validate";
import type { HulcUiCode } from "./errors";
import { shortTime } from "./format";
import { ErrorBanner, Pill, Sheet, TextField, cx } from "./parts";
import styles from "./hulc.module.css";

type Api = Pick<HulcApi, "listHeldCaptures" | "attachHeldCapture">;

export const HELD_REASON_MAX = HULC_REASON_MAX;

export function heldErrorCode(code: HulcUiCode): HulcUiCode {
  return code === "not_found" ? "cannot_open" : code;
}

export interface HeldCapturesProps {
  nightId: string;
  campusId: string;
  api: Api;
}

export function HeldCaptures({ nightId, campusId, api }: HeldCapturesProps) {
  const [held, setHeld] = useState<HulcHeldCapture[] | null>(null);
  const [hidden, setHidden] = useState(false);
  const [loadError, setLoadError] = useState<HulcUiCode | null>(null);
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const [attaching, setAttaching] = useState<HulcHeldCapture | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Attach answered 404: kept on screen with "no longer available" until the screen is left. */
  const [gone, setGone] = useState<readonly HulcHeldCapture[]>([]);

  const load = useCallback(async () => {
    setLoadError(null);
    const result = await api.listHeldCaptures(nightId);
    if (result.ok) return setHeld(result.data);
    if (result.status === 403 || result.code === "forbidden") return setHidden(true);
    setLoadError(result.code);
  }, [api, nightId]);

  useEffect(() => {
    void load();
  }, [load]);

  function toggle(id: string) {
    setShown((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  if (hidden) return null;

  const goneIds = new Set(gone.map((h) => h.captureId));
  const rows = held ? [...held, ...gone.filter((g) => !held.some((h) => h.captureId === g.captureId))] : null;

  return (
    <section className={styles.stackTight} aria-labelledby="hulc-held" data-testid="held-captures">
      <h2 id="hulc-held" className={styles.sectionTitle}>
        {HOST.heldTitle}
      </h2>
      <p className={styles.hint}>{HOST.heldBody}</p>
      {notice ? (
        <p className={cx(styles.banner, styles.bannerGood)} role="status">
          {notice}
        </p>
      ) : null}
      {loadError ? <ErrorBanner code={heldErrorCode(loadError)} onRetry={() => void load()} /> : null}
      {!held && !loadError ? (
        <p className={styles.visuallyHidden} role="status">
          {COMMON.loading}
        </p>
      ) : null}
      {rows && rows.length === 0 ? <p className={styles.muted}>{HOST.heldEmpty}</p> : null}
      {rows && rows.length > 0 ? (
        <ul className={styles.list}>
          {rows.map((h) => {
            const name = h.lastName ? `${h.firstName} ${h.lastName}` : h.firstName;
            if (goneIds.has(h.captureId)) {
              return (
                <li key={h.captureId} className={styles.inboxCard} data-held={h.captureId}>
                  <div className={styles.inboxHead}>
                    <div className={styles.rowMain}>
                      <span className={styles.rowName}>{name}</span>
                      <span className={styles.rowMeta} role="status" data-testid="no-longer-available">
                        {COMMON.noLongerAvailable}
                      </span>
                    </div>
                  </div>
                </li>
              );
            }
            const open = shown.has(h.captureId);
            return (
              <li key={h.captureId} className={styles.inboxCard} data-held={h.captureId}>
                <div className={styles.inboxHead}>
                  <div className={styles.rowMain}>
                    <span className={styles.rowName}>{name}</span>
                    <span className={styles.rowMeta}>
                      {SOURCE_LABEL[h.source]} · {shortTime(h.capturedAt)}
                      {h.email ? ` · ${h.email}` : ""}
                    </span>
                  </div>
                  {h.appliedAt ? <Pill tone="done">{HOST.heldApplied}</Pill> : null}
                </div>
                {h.responses.length > 0 ? (
                  <div className={styles.pills}>
                    {h.responses.map((r) => (
                      <Pill key={r}>{TONIGHT_LABEL_THEY[r]}</Pill>
                    ))}
                  </div>
                ) : null}
                {h.prayerNeed ? (
                  open ? (
                    <>
                      <p className={styles.prayerText} data-testid="held-prayer">
                        {h.prayerNeed}
                      </p>
                      <button type="button" className={styles.link} onClick={() => toggle(h.captureId)}>
                        {HOST.heldHidePrayer}
                      </button>
                    </>
                  ) : (
                    <button type="button" className={cx(styles.secondary, styles.small)} onClick={() => toggle(h.captureId)}>
                      {HOST.heldShowPrayer}
                    </button>
                  )
                ) : null}
                {!h.appliedAt ? (
                  <button type="button" className={cx(styles.secondary, styles.small)} onClick={() => setAttaching(h)}>
                    {HOST.heldAttach}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {attaching ? (
        <AttachSheet
          capture={attaching}
          campusId={campusId}
          onClose={() => setAttaching(null)}
          onAttach={async (reason) => {
            const capture = attaching;
            const result = await api.attachHeldCapture(nightId, capture.captureId, { reason });
            if (!result.ok && result.code === "not_found") {
              // Not an error page: the row says so, and the list is fetched again.
              setGone((current) => [...current.filter((g) => g.captureId !== capture.captureId), capture]);
              setAttaching(null);
              void load();
              return null;
            }
            if (!result.ok) return heldErrorCode(result.code);
            setAttaching(null);
            setNotice(HOST.heldAttached);
            void load();
            return null;
          }}
        />
      ) : null}
    </section>
  );
}

function AttachSheet({
  capture,
  campusId,
  onClose,
  onAttach,
}: {
  capture: HulcHeldCapture;
  campusId: string;
  onClose: () => void;
  /** Resolves to an error code, or null when attached. */
  onAttach: (reason: string) => Promise<HulcUiCode | null>;
}) {
  const uid = useId();
  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState<HulcUiCode | undefined>(undefined);
  const [errorCode, setErrorCode] = useState<HulcUiCode | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    // Checked here first (blank or over 500): never sent for the server to refuse.
    const invalid = reasonFieldError(reason);
    if (invalid) return setFieldError(invalid);
    setFieldError(undefined);
    setErrorCode(null);
    setSaving(true);
    const code = await onAttach(reason.trim());
    setSaving(false);
    if (!code) return;
    const shown = reasonServerCode(code);
    if (shown === "check_reason") setFieldError(shown);
    else setErrorCode(shown);
  }

  return (
    <Sheet title={HOST.heldAttachTitle(capture.firstName)} onClose={onClose}>
      <form className={styles.stack} onSubmit={(e) => void submit(e)} noValidate>
        <p className={styles.muted}>{HOST.heldAttachBody}</p>
        <TextField
          id={`${uid}-reason`}
          label={HOST.heldReason}
          multiline
          maxLength={HELD_REASON_MAX}
          value={reason}
          onChange={setReason}
          errorCode={fieldError}
        />
        {errorCode ? <ErrorBanner code={errorCode} /> : null}
        {errorCode === "use_confirm_reconnect" ? (
          <Link className={styles.secondary} href={`${HULC_FOLLOW_UP_HREF}?campusId=${encodeURIComponent(campusId)}`} data-testid="go-to-inbox">
            {HOST.heldGoToInbox}
          </Link>
        ) : null}
        <button type="submit" className={styles.primary} disabled={saving}>
          {saving ? HOST.heldAttaching : HOST.heldAttach}
        </button>
      </form>
    </Sheet>
  );
}
