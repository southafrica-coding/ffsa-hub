"use client";

/**
 * Home for core team (and captains following people themselves): who's overdue,
 * who's due today, and how many people they carry. Only core team has the 5 cap.
 */
import { COMMON, CORE, STAGE_LABEL } from "./copy";
import { ErrorBanner, Masthead, Pill, Tile, campusStyle, cx } from "./parts";
import { ownerCapacity } from "./roles";
import styles from "./hulc.module.css";
import type { MyPersonRow, OwnerKind } from "./view-models";

// NOT WIRED: phase 1 has no "my people" endpoint. Built against view-models.ts only.

export type CoreHomeState = "loading" | "ready" | "error";

export interface CoreHomeProps {
  state: CoreHomeState;
  viewerFirstName: string;
  ownerRole: OwnerKind;
  activeCount: number;
  overdueCount: number;
  todayCount: number;
  dueNow: MyPersonRow[];
  thisWeek: MyPersonRow[];
  /** Error state: the code (mapped to fixed copy) and the last list saved on this phone. */
  errorCode?: unknown;
  lastSaved?: { whenLabel: string; rows: MyPersonRow[] } | null;
  onOpenPerson: (personId: string) => void;
  onAddPerson: () => void;
  onRetry?: () => void;
}

export function CoreHome(props: CoreHomeProps) {
  const { state, viewerFirstName, ownerRole, activeCount, overdueCount, todayCount, onAddPerson } = props;
  const cap = ownerCapacity(ownerRole);

  if (state === "loading") {
    return (
      <main className={styles.screen} aria-busy="true">
        <div className={styles.stack}>
          <Masthead eyebrow={CORE.eyebrow} title={CORE.hello(viewerFirstName)} />
          <p className={styles.visuallyHidden} role="status">
            {COMMON.loading}
          </p>
          <div className={styles.tiles}>
            {[0, 1, 2].map((i) => (
              <div key={i} className={cx(styles.tile, styles.skeleton)} />
            ))}
          </div>
          {[0, 1, 2].map((i) => (
            <div key={i} className={styles.skeleton} data-testid="skeleton" />
          ))}
        </div>
      </main>
    );
  }

  if (state === "error") {
    const saved = props.lastSaved;
    return (
      <main className={styles.screen}>
        <div className={styles.stack}>
          <Masthead eyebrow={CORE.eyebrow} title={CORE.hello(viewerFirstName)} />
          <ErrorBanner code={props.errorCode} onRetry={props.onRetry} />
          {saved && saved.rows.length > 0 ? (
            <>
              <p className={styles.muted}>{CORE.errorLastSaved(saved.whenLabel)}</p>
              <PeopleList rows={saved.rows} onOpen={props.onOpenPerson} />
            </>
          ) : null}
        </div>
      </main>
    );
  }

  const empty = props.dueNow.length === 0 && props.thisWeek.length === 0;

  return (
    <main className={styles.screen}>
      <div className={styles.stack}>
        <Masthead eyebrow={CORE.eyebrow} title={CORE.hello(viewerFirstName)} />
        <div className={styles.tiles}>
          <Tile value={overdueCount} label={CORE.overdue} alert={overdueCount > 0} />
          <Tile value={todayCount} label={CORE.today} />
          <Tile value={cap === null ? activeCount : CORE.activeOf(activeCount, cap)} label={CORE.active} />
        </div>

        {empty ? (
          <div className={styles.empty}>
            <h2 className={styles.sectionTitle}>{CORE.emptyTitle}</h2>
            <p className={styles.muted}>{CORE.emptyBody}</p>
          </div>
        ) : (
          <>
            {props.dueNow.length > 0 ? (
              <section className={styles.stackTight}>
                <h2 className={styles.sectionTitle}>{CORE.dueNow}</h2>
                <PeopleList rows={props.dueNow} onOpen={props.onOpenPerson} />
              </section>
            ) : null}
            {props.thisWeek.length > 0 ? (
              <section className={styles.stackTight}>
                <h2 className={styles.sectionTitle}>{CORE.thisWeek}</h2>
                <PeopleList rows={props.thisWeek} onOpen={props.onOpenPerson} />
              </section>
            ) : null}
          </>
        )}

        {cap !== null ? (
          <section className={cx(styles.panel, styles.panelBone)} data-testid="capacity">
            <h2 className={styles.sectionTitle}>{CORE.capacityTitle(activeCount, cap)}</h2>
            <p className={styles.muted}>{CORE.capacityBody(cap - activeCount, cap)}</p>
          </section>
        ) : null}

        <button type="button" className={styles.primary} onClick={onAddPerson}>
          {CORE.addPerson}
        </button>
      </div>
    </main>
  );
}

function PeopleList({ rows, onOpen }: { rows: MyPersonRow[]; onOpen: (id: string) => void }) {
  return (
    <ul className={styles.list}>
      {rows.map((row) => (
        <li key={row.personId}>
          <button
            type="button"
            className={cx(
              styles.row,
              row.dueKind === "overdue" && styles.rowOverdue,
              row.dueKind === "today" && styles.rowToday
            )}
            style={row.dueKind === "week" ? campusStyle(row.campusColour) : undefined}
            onClick={() => onOpen(row.personId)}
          >
            <span className={styles.rowMain}>
              <span className={styles.rowName}>{row.displayName}</span>
              <span className={styles.rowMeta}>{row.nextStep}</span>
              <span className={styles.pills}>
                <Pill tone="muted">{STAGE_LABEL[row.stage]}</Pill>
                {row.flags.under18 ? <Pill>{COMMON.under18}</Pill> : null}
                {row.flags.noContact ? <Pill tone="muted">{COMMON.noNumber}</Pill> : null}
                {row.flags.optedOut ? <Pill tone="missing">{COMMON.optedOut}</Pill> : null}
              </span>
            </span>
            <span className={styles.rowSide}>
              <Pill tone={row.dueKind === "overdue" ? "overdue" : row.dueKind === "today" ? "today" : undefined}>
                {row.dueLabel}
              </Pill>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
