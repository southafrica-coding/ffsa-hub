"use client";

/**
 * Finish the night: counted vs added (HulcGapLine), gaps to add or explain, and Close night.
 * Only the four gap kinds get a row (In the room is not compared).
 *
 * missing = max(counted − added − explained, 0), worked out by the server. A gap is resolved
 * by adding the people or by explaining it (POST gaps). Close night stays disabled until the
 * server says canClose and nothing is waiting in the outbox; a 409 gap_unresolved from close
 * comes back as fresh gap lines and the rows re-render.
 */
import { useId, useState } from "react";
import {
  HULC_GAP_KINDS,
  HULC_GAP_REASONS,
  type HulcCloseResult,
  type HulcExplainGapBody,
  type HulcGapKind,
  type HulcGapLine,
  type HulcGapReason,
  type HulcNightDetail,
} from "@/lib/hulc/contract";
import { CLOSE, COUNTER_LABEL, GAP_REASON_LABEL } from "./copy";
import { nightLabel } from "./format";
import { ErrorBanner, Masthead, Pill, Sheet, TextField, Tile, cx } from "./parts";
import styles from "./hulc.module.css";

export type CloseNightState = "open" | "closing" | "closed";

export interface CloseNightProps {
  night: Pick<HulcNightDetail, "title" | "nightTypeName" | "startsAt" | "gaps" | "canClose">;
  state: CloseNightState;
  /** From POST close, in the closed state. */
  closed?: HulcCloseResult | null;
  /** Counter changes or guests still in the outbox: the gaps may be out of date. */
  pendingCount?: number;
  /** The gap being explained right now (its sheet shows "Saving…"). */
  explaining?: HulcGapKind | null;
  errorCode?: unknown;
  onAddNow: (kind: HulcGapKind) => void;
  /** Resolves true when the explanation was saved (the sheet then closes). */
  onExplain: (body: HulcExplainGapBody) => Promise<boolean> | boolean;
  onClose: () => void;
  onBack: () => void;
}

/** The four gap kinds, in counter order; anything else is ignored. */
export function gapRows(lines: readonly HulcGapLine[]): HulcGapLine[] {
  return HULC_GAP_KINDS.flatMap((kind) => lines.filter((line) => line.kind === kind).slice(0, 1));
}

export function unresolvedGaps(lines: readonly HulcGapLine[]): HulcGapLine[] {
  return gapRows(lines).filter((line) => line.missing > 0);
}

/**
 * Lines from a 409 gap_unresolved carry only the kinds still missing people. Every other kind
 * keeps its line from before. The server's lines win.
 */
export function mergeGapLines(current: readonly HulcGapLine[], fresh: readonly HulcGapLine[]): HulcGapLine[] {
  const byKind = new Map(current.map((line) => [line.kind, line] as const));
  for (const line of fresh) byKind.set(line.kind, line);
  return HULC_GAP_KINDS.flatMap((kind) => {
    const line = byKind.get(kind);
    return line ? [line] : [];
  });
}

/**
 * Captains / admins: people added (+ optional owner split in tiles), no "Thanks for hosting".
 * Hosts (capturesAdded only): "Thanks for hosting" and numbers added. Neither: no lede.
 */
function closeLede(closed?: HulcCloseResult | null): string | undefined {
  if (closed?.peopleAdded !== undefined) return CLOSE.closedBody(closed.peopleAdded);
  if (closed?.capturesAdded !== undefined) return CLOSE.closedBodyHost(closed.capturesAdded);
  return undefined;
}

export function CloseNight({
  night,
  state,
  closed,
  pendingCount = 0,
  explaining = null,
  errorCode,
  onAddNow,
  onExplain,
  onClose,
  onBack,
}: CloseNightProps) {
  const uid = useId();
  const [reasonFor, setReasonFor] = useState<HulcGapLine | null>(null);
  const label = nightLabel(night);

  if (state === "closed") {
    return (
      <main className={styles.screen}>
        <div className={styles.stack}>
          <Masthead eyebrow={label} title={CLOSE.closedTitle} lede={closeLede(closed)} />
          {closed ? (
            <div className={styles.tiles}>
              {closed.peopleAdded !== undefined ? (
                <Tile value={closed.peopleAdded} label={CLOSE.summaryAdded} />
              ) : closed.capturesAdded !== undefined ? (
                <Tile value={closed.capturesAdded} label={CLOSE.summaryNumbers} />
              ) : null}
              {closed.withOwner === undefined ? null : <Tile value={closed.withOwner} label={CLOSE.summaryWithOwner} />}
              {closed.waitingForOwner === undefined ? null : <Tile value={closed.waitingForOwner} label={CLOSE.summaryWaiting} />}
            </div>
          ) : null}
          <button type="button" className={styles.secondary} onClick={onBack}>
            {CLOSE.back}
          </button>
        </div>
      </main>
    );
  }

  const rows = gapRows(night.gaps);
  const gaps = unresolvedGaps(night.gaps);
  const closing = state === "closing";
  const waiting = pendingCount > 0;
  const canClose = night.canClose && gaps.length === 0 && !waiting && !closing;

  return (
    <main className={styles.screen}>
      <div className={styles.stack}>
        <Masthead eyebrow={`${CLOSE.eyebrow} · ${label}`} title={CLOSE.title} lede={CLOSE.lede} />

        <div className={styles.gapTable}>
          {rows.map((line) => (
            <div key={line.kind} className={styles.gapRow} data-row={line.kind}>
              <span className={styles.gapLabel}>{COUNTER_LABEL[line.kind]}</span>
              <span className={styles.gapNums}>
                {CLOSE.counted} {line.counted}{line.added === undefined ? null : <> · {CLOSE.added} {line.added}</>}
                {line.explained > 0 ? ` · ${CLOSE.explainedCount} ${line.explained}` : ""}
              </span>
              {line.missing > 0 ? (
                <Pill tone="missing">{CLOSE.missingPill(line.missing)}</Pill>
              ) : line.explained > 0 ? (
                <Pill tone="muted">{CLOSE.explainedPill}</Pill>
              ) : (
                <Pill tone="done">{CLOSE.donePill}</Pill>
              )}
            </div>
          ))}
        </div>

        {gaps.map((line) => (
          <section key={line.kind} className={styles.gapCard} data-gap={line.kind} aria-label={COUNTER_LABEL[line.kind]}>
            <h2 className={styles.gapCardTitle}>{CLOSE.gapTitle(line.kind, line.missing)}</h2>
            <p className={styles.hint}>{CLOSE.gapBody}</p>
            <div className={styles.buttonRow}>
              <button type="button" className={styles.primary} onClick={() => onAddNow(line.kind)}>
                {CLOSE.addNow}
              </button>
              <button type="button" className={styles.secondary} onClick={() => setReasonFor(line)}>
                {CLOSE.leftNoDetails}
              </button>
            </div>
          </section>
        ))}

        {waiting ? (
          <p className={cx(styles.banner, styles.bannerWarn)} role="status" data-testid="still-sending">
            {CLOSE.stillSending(pendingCount)}
          </p>
        ) : gaps.length === 0 && night.canClose ? (
          <p className={cx(styles.banner, styles.bannerGood)} role="status">
            {CLOSE.ready}
          </p>
        ) : null}

        {errorCode ? <ErrorBanner code={errorCode} /> : null}

        <div className={styles.stackTight}>
          <button
            type="button"
            className={styles.primary}
            disabled={!canClose}
            aria-describedby={gaps.length > 0 ? `${uid}-close-why` : undefined}
            onClick={onClose}
          >
            {closing ? CLOSE.closing : CLOSE.closeNight}
          </button>
          {gaps.length > 0 ? (
            <p id={`${uid}-close-why`} className={styles.hint}>
              {CLOSE.resolveFirst(gaps.length)}
            </p>
          ) : null}
          <button type="button" className={styles.secondary} onClick={onBack}>
            {CLOSE.back}
          </button>
        </div>
      </div>

      {reasonFor ? (
        <ReasonSheet
          line={reasonFor}
          saving={explaining === reasonFor.kind}
          onClose={() => setReasonFor(null)}
          onSave={async (body) => {
            if (await onExplain(body)) setReasonFor(null);
          }}
        />
      ) : null}
    </main>
  );
}

function ReasonSheet({
  line,
  saving,
  onClose,
  onSave,
}: {
  line: HulcGapLine;
  saving: boolean;
  onClose: () => void;
  onSave: (body: HulcExplainGapBody) => void;
}) {
  const uid = useId();
  const [reason, setReason] = useState<HulcGapReason | null>(null);
  const [quantity, setQuantity] = useState(line.missing);
  const [note, setNote] = useState("");
  const many = line.missing > 1;
  return (
    <Sheet title={many ? CLOSE.reasonTitleMany : CLOSE.reasonTitle} onClose={onClose}>
      <div className={styles.stack}>
        <p className={styles.muted}>{CLOSE.reasonBody}</p>
        <fieldset className={styles.field}>
          <legend className={styles.visuallyHidden}>{many ? CLOSE.reasonTitleMany : CLOSE.reasonTitle}</legend>
          <div className={cx(styles.radioPair, styles.radioStack)}>
            {HULC_GAP_REASONS.map((key) => (
              <label key={key} className={styles.radio}>
                <input type="radio" name={`${uid}-reason`} value={key} checked={reason === key} onChange={() => setReason(key)} />
                {GAP_REASON_LABEL[key]}
              </label>
            ))}
          </div>
        </fieldset>
        {many ? (
          <div className={styles.field} data-testid="quantity">
            <span className={styles.label} id={`${uid}-qty`}>
              {CLOSE.howMany(line.missing)}
            </span>
            <div className={cx(styles.counter)} role="group" aria-labelledby={`${uid}-qty`}>
              <button
                type="button"
                className={styles.counterButton}
                aria-label={CLOSE.fewer}
                disabled={quantity <= 1}
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              >
                −
              </button>
              <output className={styles.counterNum}>{quantity}</output>
              <button
                type="button"
                className={styles.counterButton}
                aria-label={CLOSE.more}
                disabled={quantity >= line.missing}
                onClick={() => setQuantity((q) => Math.min(line.missing, q + 1))}
              >
                +
              </button>
            </div>
          </div>
        ) : null}
        <TextField id={`${uid}-note`} label={CLOSE.reasonNote} optional multiline maxLength={500} value={note} onChange={setNote} />
        <button
          type="button"
          className={styles.primary}
          disabled={!reason || saving}
          onClick={() =>
            reason && onSave({ kind: line.kind, reason, quantity: Math.min(Math.max(1, quantity), line.missing), note: note.trim() || null })
          }
        >
          {saving ? CLOSE.saving : CLOSE.reasonSave}
        </button>
      </div>
    </Sheet>
  );
}
