"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { summarise } from "@/lib/okrs/events";
import type { OkrStatus } from "@/types/okrs";
import s from "./dept-okrs.module.css";
import { postDepartmentUpdate } from "./dept-api";
import {
  QUICK_NOTES,
  STATUS_TEXT,
  ago,
  carriedValue,
  failureMessage,
  freshness,
  parseMetricInput,
  shortDate,
  shortName,
  type BoardKr,
  type DeptCluster,
  type SaveFailure,
} from "./dept-model";
import { StatusIcon } from "./status-icon";
import { useKrHistory } from "./use-kr-history";

/** Picker order from the mockup: left to right, the way a key result travels. */
const PICKER: OkrStatus[] = ["not_started", "in_progress", "moving_forward", "stuck", "complete"];

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * One key result: bottom sheet on a phone, side panel on desktop. Pick a
 * status, say what changed, post it as a department update. History below.
 *
 * Status still only moves through a check-in: the picker is the check-in form,
 * not a status field.
 */
export function KrSheet({
  item,
  deptName,
  deptKey,
  canEdit,
  preset,
  now,
  onClose,
  onPrev,
  onNext,
  onPosted,
  onEditKr,
}: {
  item: BoardKr;
  deptName: string;
  deptKey: DeptCluster | "neutral";
  canEdit: boolean;
  preset: OkrStatus | null;
  now: Date;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onPosted: (krId: string, status: OkrStatus, value: number | null, at: string) => void;
  onEditKr?: () => void;
}) {
  const { kr } = item;
  const [mounted, setMounted] = useState(false);
  const [status, setStatus] = useState<OkrStatus>(preset ?? kr.current_status);
  const [note, setNote] = useState("");
  const [figure, setFigure] = useState("");
  const [posting, setPosting] = useState(false);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const [figureBad, setFigureBad] = useState(false);
  const [posted, setPosted] = useState(false);
  const { state: history, reload } = useKrHistory(kr.id);
  const sheetRef = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const titleId = useId();
  const noteId = useId();
  const figId = useId();

  useEffect(() => setMounted(true), []);

  // A new key result (prev/next) starts a fresh form.
  useEffect(() => {
    setStatus(preset ?? kr.current_status);
    setNote("");
    setFigure("");
    setFailure(null);
    setFigureBad(false);
    setPosted(false);
    // Only on a new key result; a refreshed status after our own post must not wipe the confirmation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kr.id, preset]);

  // Focus in on open, back to the row on close, Escape closes, Tab stays inside.
  useEffect(() => {
    if (!mounted) return;
    const returnTo = document.activeElement as HTMLElement | null;
    sheetRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab" || !sheetRef.current) return;
      const nodes = Array.from(sheetRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === sheetRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (returnTo && document.contains(returnTo)) returnTo.focus();
    };
  }, [mounted]);

  const hasMetric = kr.metric_start !== null && kr.metric_target !== null && kr.metric_start !== kr.metric_target;
  const parsed = parseMetricInput(figure);
  const typed = parsed.ok ? parsed.value : null;

  async function post(e: React.FormEvent) {
    e.preventDefault();
    if (posting) return;
    if (hasMetric && !parsed.ok) {
      setFigureBad(true);
      return;
    }
    setFigureBad(false);
    setFailure(null);
    setPosting(true);
    // A blank field keeps the current figure: the placeholder is not a value,
    // and posting null would wipe it (the trigger copies value into current_value).
    const value = carriedValue(hasMetric && parsed.ok ? parsed.value : null, kr.current_value);
    const r = await postDepartmentUpdate(kr.id, { status, value, comment: note.trim() || null });
    setPosting(false);
    if (!r.ok) {
      setFailure(r.kind);
      return;
    }
    setPosted(true);
    setNote("");
    setFigure("");
    onPosted(kr.id, status, value, r.at);
    reload();
  }

  if (!mounted) return null;

  const fresh = freshness(kr.last_checkin_at, now);
  const entries = history.status === "ready" ? history.entries : [];

  return createPortal(
    <div className={s.root} data-dept={deptKey}>
      <div className={s.scrim} onClick={onClose} aria-hidden />
      <aside
        ref={sheetRef}
        className={s.sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className={s.grab} aria-hidden />
        <div className={s.shIn}>
          <div className={s.shNav}>
            <span className={s.eyebrow}>
              {item.objectiveShort} · KR {item.code}
            </span>
            <span className={s.navb}>
              <button type="button" className={s.sq} onClick={onPrev} disabled={!onPrev} aria-label="Previous key result">
                ‹
              </button>
              <button type="button" className={s.sq} onClick={onNext} disabled={!onNext} aria-label="Next key result">
                ›
              </button>
              <button type="button" className={s.sq} onClick={onClose} aria-label="Close">
                ✕
              </button>
            </span>
          </div>

          <p id={titleId} className={s.shKr}>
            {kr.description}
          </p>
          <div className={s.shRow}>
            <span className={`${s.pill} ${s[`p-${kr.current_status}`]}`}>{STATUS_TEXT[kr.current_status]}</span>
            {kr.last_checkin_at ? (
              <span className={fresh === "stale" ? s.stale : undefined}>
                Last {deptName} update {ago(kr.last_checkin_at, now)}
              </span>
            ) : (
              <span>No {deptName} update yet</span>
            )}
          </div>

          {hasMetric && (
            <div className={s.sec}>
              <div className={s.secT}>
                Progress
                <span className={s.num}>
                  {kr.current_value ?? kr.metric_start}
                  {typed !== null && typed !== kr.current_value ? (
                    <>
                      {" "}→ <b style={{ color: "var(--o-t1)" }}>{typed}</b>
                    </>
                  ) : null}{" "}
                  of {kr.metric_target}
                  {kr.metric_unit ? ` ${kr.metric_unit}` : ""}
                </span>
              </div>
              <ProgressBar
                start={kr.metric_start as number}
                target={kr.metric_target as number}
                current={kr.current_value}
                typed={typed}
              />
            </div>
          )}

          {canEdit ? (
            <form onSubmit={post} noValidate>
              <fieldset className={s.sec} style={{ border: 0, padding: 0, margin: "22px 0 0", minWidth: 0 }}>
                <legend className={s.secT} style={{ width: "100%" }}>
                  How&rsquo;s it going?<span>Pick one</span>
                </legend>
                <div className={s.picker} role="radiogroup" aria-label="Status">
                  {PICKER.map((st) => (
                    <button
                      key={st}
                      type="button"
                      role="radio"
                      aria-checked={status === st}
                      className={s.opt}
                      onClick={() => setStatus(st)}
                    >
                      <StatusIcon status={st} />
                      <span>{STATUS_TEXT[st]}</span>
                    </button>
                  ))}
                </div>
              </fieldset>

              <div className={s.sec}>
                <div className={s.secT}>
                  <label htmlFor={noteId}>What changed for {deptName}?</label>
                  <span>Optional</span>
                </div>
                {hasMetric && (
                  <div className={s.fieldRow}>
                    <label htmlFor={figId}>{kr.metric_unit ? `${capitalise(kr.metric_unit)} now` : "Figure now"}</label>
                    <input
                      id={figId}
                      className={s.note}
                      inputMode="decimal"
                      value={figure}
                      placeholder={kr.current_value !== null ? String(kr.current_value) : ""}
                      aria-invalid={figureBad}
                      aria-describedby={figureBad ? `${figId}-err` : undefined}
                      onChange={(e) => {
                        setFigure(e.target.value);
                        setFigureBad(false);
                      }}
                    />
                  </div>
                )}
                {figureBad && (
                  <p id={`${figId}-err`} className={s.fieldErr}>
                    Use a plain number, like 14.
                  </p>
                )}
                <textarea
                  id={noteId}
                  className={s.note}
                  value={note}
                  maxLength={2000}
                  placeholder="The line the team needs next month."
                  onChange={(e) => setNote(e.target.value)}
                />
                <div className={s.hint}>
                  {QUICK_NOTES.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => setNote((n) => (n.trim() ? `${n.trim()} ${q}.` : `${q}.`))}
                    >
                      {q}
                    </button>
                  ))}
                </div>
                {!hasMetric && onEditKr && (
                  <button type="button" className={s.link} onClick={onEditKr}>
                    + Track a number for this key result
                  </button>
                )}
                {failure && (
                  <p className={s.alert} role="alert">
                    {failureMessage(failure)}
                  </p>
                )}
                {posted && !failure && (
                  <p className={s.ok} role="status">
                    Posted as a {deptName} update.
                  </p>
                )}
                <button type="submit" className={`${s.btn} ${s.btnYellow} ${s.save}`} disabled={posting}>
                  {posting ? "Posting…" : `Post ${deptName} update`}
                </button>
                <p className={s.posted}>
                  Posts as a {deptName} department update. Your name is kept for the record only.
                </p>
              </div>
            </form>
          ) : (
            <p className={s.readNote} style={{ marginTop: 18 }}>
              Only {deptName}&rsquo;s leaders and admins can post updates. The history is below.
            </p>
          )}

          {kr.notes && (
            <div className={s.sec}>
              <div className={s.secT}>Notes</div>
              <p className={s.tlB} style={{ whiteSpace: "pre-wrap", marginTop: 0 }}>
                {kr.notes}
              </p>
            </div>
          )}

          <div className={s.sec}>
            <div className={s.secT}>
              {deptName} updates
              {history.status === "ready" && (
                <span>
                  {entries.length} {entries.length === 1 ? "entry" : "entries"}
                </span>
              )}
            </div>
            {history.status === "loading" && (
              <div aria-busy="true" aria-label="Loading updates">
                <div className={s.skel} style={{ width: "60%" }} />
                <div className={s.skel} style={{ width: "90%" }} />
                <div className={s.skel} style={{ width: "40%" }} />
              </div>
            )}
            {history.status === "error" && (
              <div className={s.alert} role="alert">
                {history.kind === "network" ? "You look offline, so the updates didn't load." : "The updates didn't load."}{" "}
                <button type="button" className={s.link} style={{ minHeight: 0, textDecoration: "underline" }} onClick={reload}>
                  Try again
                </button>
              </div>
            )}
            {history.status === "ready" && entries.length === 0 && (
              <p className={s.readNote}>No updates yet. The first one sets where {deptName} stands on this.</p>
            )}
            {history.status === "ready" && entries.length > 0 && (
              <ol className={s.tl}>
                {entries.map((e) =>
                  e.kind === "checkin" ? (
                    <li key={`c-${e.checkin.id}`} className={`${s.tlI} ${s.tlC}`}>
                      <div className={s.tlH}>
                        <b>{deptName} update</b> · {shortDate(e.checkin.checkin_on || e.at, now)} ·
                        <span className={`${s.pill} ${s[`p-${e.checkin.status}`]}`}>{STATUS_TEXT[e.checkin.status]}</span>
                        {e.checkin.value !== null && e.checkin.value !== undefined && (
                          <span className={s.num}>
                            {e.checkin.value}
                            {kr.metric_unit ? ` ${kr.metric_unit}` : ""}
                          </span>
                        )}
                      </div>
                      {e.checkin.comment && <div className={s.quote}>{e.checkin.comment}</div>}
                      {shortName(e.author) && <div className={s.audit}>Posted by {shortName(e.author)}</div>}
                    </li>
                  ) : (
                    <li key={`e-${e.event.id}`} className={s.tlI}>
                      <div className={s.tlH}>
                        <b>{deptName}</b> · {shortDate(e.at, now)}
                      </div>
                      <div className={s.tlB}>{summarise(e.event)}</div>
                      {shortName(e.author) && <div className={s.audit}>Edited by {shortName(e.author)}</div>}
                    </li>
                  )
                )}
              </ol>
            )}
            {history.status === "ready" && history.truncated && (
              <p className={s.audit}>Showing the most recent 100 entries.</p>
            )}
          </div>

          {canEdit && onEditKr && (
            <div className={s.sec}>
              <button type="button" className={s.link} onClick={onEditKr}>
                Edit key result
              </button>
            </div>
          )}
        </div>
      </aside>
    </div>,
    document.body
  );
}

function capitalise(t: string) {
  return t ? t[0].toUpperCase() + t.slice(1) : t;
}

function ProgressBar({ start, target, current, typed }: { start: number; target: number; current: number | null; typed: number | null }) {
  const pct = (v: number) => Math.min(100, Math.max(0, ((v - start) / (target - start)) * 100));
  const base = current === null ? 0 : pct(current);
  const next = typed === null ? base : pct(typed);
  return (
    <div className={s.progBar} role="img" aria-label={`${Math.round(Math.max(base, next))}% of the target`}>
      <span style={{ width: `${Math.min(base, next)}%` }} />
      <span style={{ width: `${Math.max(0, next - base)}%` }} />
    </div>
  );
}
