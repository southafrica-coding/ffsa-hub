"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { CalendarX2, Lock, RefreshCw, TriangleAlert } from "lucide-react";
import type { RunSheetNote } from "@/lib/missio/serve-join/pco-plan-items";
import { buildRunSheetModel, type RunSheetRow, type RunSheetSection } from "./run-sheet-model";
import { RUN_SHEET_COPY, type RunSheetProblem, type RunSheetState } from "./run-sheet-state";
import styles from "./sundays-module.module.css";

/** The Run sheet tab. Server text is never shown: every state uses our own copy. */
export function RunSheetView({ state, onRetry }: { state: RunSheetState; onRetry?: () => void }) {
  if (state.kind === "ok") return <RunSheetReady sheet={state.sheet} />;
  if (state.kind === "loading") return <RunSheetLoading />;
  return <RunSheetStatus problem={state.kind} onRetry={onRetry} />;
}

export function RunSheetLoading() {
  return (
    <div className={styles.page} data-testid="run-sheet" data-status="loading" aria-busy="true">
      <p className={styles.loadingMsg} role="status">
        {RUN_SHEET_COPY.loading.title}
      </p>
      <div className={styles.skelSheet} aria-hidden="true">
        <span className={`${styles.skel} ${styles.skelTitle}`} />
        <span className={styles.skel} />
        <span className={`${styles.skel} ${styles.skelHalf}`} />
        <span className={styles.skel} />
        <span className={styles.skel} />
        <span className={`${styles.skel} ${styles.skelHalf}`} />
      </div>
    </div>
  );
}

function RunSheetStatus({ problem, onRetry }: { problem: Exclude<RunSheetProblem, "loading">; onRetry?: () => void }) {
  const router = useRouter();
  const copy = RUN_SHEET_COPY[problem];
  const bad = problem === "unavailable";
  const Icon = bad ? TriangleAlert : problem === "unauthenticated" || problem === "forbidden" ? Lock : CalendarX2;
  return (
    <div className={`${styles.page} ${styles.status}`} data-testid="run-sheet" data-status={problem}>
      <span className={styles.statusIcon} data-tone={bad ? "bad" : undefined} aria-hidden="true">
        <Icon />
      </span>
      <h1>{copy.title}</h1>
      {copy.body.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {problem === "unavailable" ? (
        <div className={styles.statusActs}>
          <button
            type="button"
            className={styles.btn}
            onClick={() => (onRetry ? onRetry() : router.refresh())}
            data-testid="run-sheet-retry"
          >
            <RefreshCw aria-hidden="true" size={16} />
            Try again
          </button>
        </div>
      ) : null}
      {problem === "unauthenticated" ? (
        <div className={styles.statusActs}>
          <Link href="/login" className={styles.btn} data-testid="run-sheet-sign-in">
            Sign in
          </Link>
        </div>
      ) : null}
    </div>
  );
}

function useDesktop(): boolean {
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const query = window.matchMedia("(min-width: 768px)");
    setDesktop(query.matches);
  }, []);
  return desktop;
}

function NoteList({ notes }: { notes: readonly RunSheetNote[] }) {
  return (
    <div className={styles.notesBody}>
      {notes.map((note, index) => (
        <div key={`${note.category}-${index}`}>
          <p className={styles.noteCat}>{note.category}</p>
          <p className={styles.noteBody}>{note.content}</p>
        </div>
      ))}
    </div>
  );
}

function RunSheetReady({ sheet }: { sheet: Extract<RunSheetState, { kind: "ok" }>["sheet"] }) {
  const model = useMemo(() => buildRunSheetModel(sheet), [sheet]);
  const desktop = useDesktop();
  return (
    <div className={styles.page} data-testid="run-sheet" data-status="ok">
      <header>
        <p className={styles.eyebrow}>{model.dateLabel}</p>
        <h1 className={styles.title}>{model.title}</h1>
        {model.seriesTitle ? <p className={styles.series}>{model.seriesTitle}</p> : null}
        {model.times.length ? (
          <ul className={styles.times} data-testid="run-sheet-times">
            {model.times.map((time, index) => (
              <li key={`${time.label}-${index}`}>
                <span className={styles.timeKind}>{time.label}</span>
                <span className={styles.mono}>{time.value}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <p className={styles.stamps} data-testid="run-sheet-stamps">
          {model.updatedLabel ? <>Updated in Planning Center {model.updatedLabel} · </> : null}
          {model.fetchedLabel ? <>Synced {model.fetchedLabel}</> : null}
        </p>
        {model.serviceMinutes != null || model.facts.length ? (
          <div className={styles.facts}>
            {model.serviceMinutes != null ? (
              <span className={styles.total} data-testid="run-sheet-total">
                Service {model.serviceMinutes} min recorded
              </span>
            ) : null}
            {model.facts.map((note, index) => (
              <span key={`${note.category}-${index}`} className={styles.chip}>
                <b>{note.category}</b>
                {note.content}
              </span>
            ))}
          </div>
        ) : null}
        {model.anyApprox ? (
          <p className={styles.hint} data-testid="run-sheet-approx-hint">
            Times marked ≈ are approximate, because an earlier item has no length.
          </p>
        ) : null}
      </header>
      {model.planNotes.length ? (
        // key: re-mount once the viewport is known so desktop opens plan notes by default.
        <details key={desktop ? "d" : "m"} className={styles.notes} open={desktop} data-testid="run-sheet-plan-notes">
          <summary>
            Plan notes <span className={`${styles.count} ${styles.mono}`}>{model.planNotes.length}</span>
          </summary>
          <NoteList notes={model.planNotes} />
        </details>
      ) : null}
      {model.sections.length ? (
        model.sections.map((section) => <Section key={section.position} section={section} />)
      ) : (
        <p className={styles.section}>Planning Center has no items in this plan yet.</p>
      )}
    </div>
  );
}

function Section({ section }: { section: RunSheetSection }) {
  return (
    <section aria-label={section.label ?? undefined} data-testid={`run-sheet-${section.position}`}>
      {section.label ? <h2 className={styles.section}>{section.label}</h2> : <div className={styles.section} aria-hidden="true" />}
      <ol className={styles.sheet}>
        {section.rows.map((row) => (
          <li key={row.id}>
            <Row row={row} />
          </li>
        ))}
      </ol>
    </section>
  );
}

function Row({ row }: { row: RunSheetRow }) {
  if (row.type === "header") {
    return (
      <div className={styles.header} data-testid={`run-sheet-header-${row.id}`}>
        {row.title}
      </div>
    );
  }
  return (
    <div className={styles.row} data-testid={`run-sheet-item-${row.id}`}>
      <span
        className={`${styles.clock} ${styles.mono} ${row.clock?.approx ? styles.approx : ""}`}
        data-testid={`run-sheet-clock-${row.id}`}
      >
        {row.clock ? (
          <>
            {row.clock.approx ? <span aria-label="about">≈</span> : null}
            {row.clock.at}
          </>
        ) : null}
      </span>
      <div className={styles.itemMain}>
        <p className={styles.itemTitle}>{row.title}</p>
        {row.sub ? <p className={styles.itemSub}>{row.sub}</p> : null}
        {row.notes.length ? (
          <details className={`${styles.notes} ${styles.itemNotes}`}>
            <summary>Item notes</summary>
            <NoteList notes={row.notes} />
          </details>
        ) : null}
      </div>
      <div className={styles.meta}>
        {row.songKey ? (
          <span className={`${styles.key} ${styles.mono}`} aria-label={`Key ${row.songKey}`}>
            {row.songKey}
          </span>
        ) : null}
        <span className={`${styles.len} ${styles.mono}`}>{row.lengthLabel ?? "No length"}</span>
      </div>
    </div>
  );
}
