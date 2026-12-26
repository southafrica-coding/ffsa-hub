"use client";

/**
 * "Your people" (GET my-people: HulcMyPerson[], owner = me), on the Follow-up home for anyone
 * who follows people up (core team, captains, helpers). Rows link to the person page.
 *
 * Tiles come from the rows only: overdue (next step date passed), due today, and active
 * people. Only core team carry the HULC_CORE_TEAM_CAP limit; captains have no cap, so they see
 * a plain count and no capacity panel.
 */
import Link from "next/link";
import { useId, useState } from "react";
import { HULC_CORE_TEAM_CAP, type HulcMyPerson } from "@/lib/hulc/contract";
import { isMyPersonOverdue48h, safeWhatsAppHref, type HulcMyPersonWave4 } from "./wave4-types";
import { COMMON, CORE, SIDE_STATE_LABEL, STAGE_LABEL } from "./copy";
import { dayAndTime } from "./format";
import { personHref } from "./hrefs";
import { ErrorBanner, Masthead, Pill, Tile, cx } from "./parts";
import styles from "./hulc.module.css";

export type CoreHomeState = "loading" | "ready" | "error";

export type DueKind = "overdue" | "today" | "later" | "none";

const SAST_DAY = new Intl.DateTimeFormat("en-ZA", { timeZone: "Africa/Johannesburg", year: "numeric", month: "2-digit", day: "2-digit" });

/** When the person's next step is due, against `now`, by the SAST calendar day. */
export function dueKind(person: Pick<HulcMyPerson, "nextStepAt">, now: number = Date.now()): DueKind {
  if (!person.nextStepAt) return "none";
  const at = Date.parse(person.nextStepAt);
  if (Number.isNaN(at)) return "none";
  if (SAST_DAY.format(at) === SAST_DAY.format(now)) return at < now ? "overdue" : "today";
  return at < now ? "overdue" : "later";
}

/** Data's "active" (for the cap): not rooted, side state none or meetup_needed. */
export function isActive(person: Pick<HulcMyPerson, "stage" | "sideState">): boolean {
  return person.stage !== "rooted" && (person.sideState === null || person.sideState === "meetup_needed");
}

const DUE_ORDER: Record<DueKind, number> = { overdue: 0, today: 1, later: 2, none: 3 };

/** Overdue first, then today, then later (soonest first), then no next step (newest owner first). */
export function sortMyPeople<T extends HulcMyPerson>(people: readonly T[], now: number = Date.now()): T[] {
  return [...people].sort((a, b) => {
    const order = DUE_ORDER[dueKind(a, now)] - DUE_ORDER[dueKind(b, now)];
    if (order !== 0) return order;
    if (a.nextStepAt && b.nextStepAt) return Date.parse(a.nextStepAt) - Date.parse(b.nextStepAt);
    return Date.parse(b.ownerAssignedAt ?? b.createdAt) - Date.parse(a.ownerAssignedAt ?? a.createdAt);
  });
}

/**
 * Instant, case-insensitive search over the loaded "Your people" rows: name, next step,
 * summary, stage and status labels. Every word typed must match somewhere.
 */
export function matchesMyPeopleSearch(person: HulcMyPerson, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = [
    person.displayName,
    person.nextStep ?? "",
    person.summary ?? "",
    STAGE_LABEL[person.stage] ?? person.stage,
    person.sideState ? SIDE_STATE_LABEL[person.sideState] ?? person.sideState : "",
    person.isMinor ? COMMON.under18 : "",
  ]
    .join(" ")
    .toLowerCase();
  return words.every((w) => haystack.includes(w));
}

export interface CoreHomeProps {
  state: CoreHomeState;
  people: readonly HulcMyPersonWave4[];
  /** Core team only (not a captain anywhere): show N of HULC_CORE_TEAM_CAP and the capacity panel. */
  capped: boolean;
  errorCode?: unknown;
  onRetry?: () => void;
  now?: number;
}

function PeopleSearch({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  const id = useId();
  return (
    <div className={styles.searchRow} role="search">
      <label htmlFor={id} className={styles.visuallyHidden}>
        Search your people
      </label>
      <input
        id={id}
        type="search"
        className={styles.input}
        placeholder="Search by name, next step, stage or status…"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="off"
        enterKeyHint="search"
        data-testid="my-people-search"
      />
      {value ? (
        <button type="button" className={styles.searchClear} onClick={() => onChange("")} aria-label="Clear search">
          Clear
        </button>
      ) : null}
    </div>
  );
}

export function CoreHome({ state, people, capped, errorCode, onRetry, now = Date.now() }: CoreHomeProps) {
  const [query, setQuery] = useState("");
  if (state === "loading") {
    return (
      <section className={styles.stackTight} aria-busy="true" data-testid="my-people">
        <Masthead title={CORE.title} level={2} />
        <p className={styles.visuallyHidden} role="status">
          {COMMON.loading}
        </p>
        {[0, 1, 2].map((i) => (
          <div key={i} className={styles.skeleton} data-testid="skeleton" />
        ))}
      </section>
    );
  }

  if (state === "error") {
    return (
      <section className={styles.stackTight} data-testid="my-people">
        <Masthead title={CORE.title} level={2} />
        <ErrorBanner code={errorCode} onRetry={onRetry} />
      </section>
    );
  }

  const sorted = sortMyPeople(people, now);
  // S6: count next-step overdue people plus people marked 48h overdue (not contacted) by PR #895.
  const overdue = sorted.filter((p) => dueKind(p, now) === "overdue" || isMyPersonOverdue48h(p)).length;
  const today = sorted.filter((p) => dueKind(p, now) === "today").length;
  const active = people.filter(isActive).length;
  const visible = sorted.filter((p) => matchesMyPeopleSearch(p, query));

  return (
    <section className={styles.stackTight} data-testid="my-people">
      <Masthead title={CORE.title} level={2} />
      <div className={styles.tiles}>
        <Tile value={overdue} label={CORE.overdue} alert={overdue > 0} />
        <Tile value={today} label={CORE.today} />
        <Tile value={capped ? CORE.activeOf(active, HULC_CORE_TEAM_CAP) : active} label={CORE.active} />
      </div>

      {people.length > 0 ? <PeopleSearch value={query} onChange={setQuery} /> : null}

      {sorted.length === 0 ? (
        <div className={styles.empty}>
          <h3 className={styles.sectionTitle}>{CORE.emptyTitle}</h3>
          <p className={styles.muted}>{CORE.emptyBody}</p>
        </div>
      ) : (
        visible.length === 0 ? (
          <div className={styles.empty} data-testid="my-people-no-match" role="status">
            <h3 className={styles.sectionTitle}>No one matches “{query.trim()}”</h3>
            <p className={styles.muted}>Try part of a name, a next step, a stage or a status.</p>
            <button type="button" className={styles.secondary} onClick={() => setQuery("")}>
              Clear search
            </button>
          </div>
        ) : (
        <>
        {query.trim() ? (
          <p className={styles.muted} role="status" data-testid="my-people-match-count">
            {visible.length} of {sorted.length} {sorted.length === 1 ? "person" : "people"}
          </p>
        ) : null}
        <ul className={styles.list}>
          {visible.map((person) => {
            const due = dueKind(person, now);
            const overdue48 = isMyPersonOverdue48h(person);
            const showOverdueStyle = due === "overdue" || overdue48;
            return (
              <li key={person.id} className={styles.rowWrap}>
                <Link
                  className={cx(styles.row, showOverdueStyle && styles.rowOverdue, !showOverdueStyle && due === "today" && styles.rowToday)}
                  href={personHref(person.id)}
                  data-person={person.id}
                >
                  <span className={styles.rowMain}>
                    <span className={styles.rowName}>{person.displayName}</span>
                    <span className={styles.rowMeta}>{person.nextStep ?? CORE.noNextStep}</span>
                    <span className={styles.pills}>
                      <Pill tone="muted">{STAGE_LABEL[person.stage]}</Pill>
                      {overdue48 ? <Pill tone="overdue">{CORE.overdue48h}</Pill> : null}
                      {person.isMinor ? <Pill>{COMMON.under18}</Pill> : null}
                      {person.sideState === "opted_out" ? <Pill tone="missing">{COMMON.optedOut}</Pill> : null}
                      {person.sideState && person.sideState !== "opted_out" ? (
                        <Pill tone="muted">{SIDE_STATE_LABEL[person.sideState]}</Pill>
                      ) : null}
                    </span>
                  </span>
                  {person.nextStepAt ? (
                    <span className={styles.rowSide}>
                      <Pill tone={due === "overdue" ? "overdue" : due === "today" ? "today" : undefined}>
                        {due === "overdue" ? CORE.overdue : due === "today" ? CORE.today : dayAndTime(person.nextStepAt)}
                      </Pill>
                    </span>
                  ) : null}
                </Link>
                {!person.isMinor && person.sideState !== "opted_out" && safeWhatsAppHref(person.whatsappTemplate?.url) ? (
                  <a
                    className={cx(styles.secondary, styles.rowWhatsapp)}
                    href={safeWhatsAppHref(person.whatsappTemplate?.url) ?? undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="my-people-whatsapp"
                    aria-label={`${CORE.whatsappQuick} ${person.displayName}`}
                  >
                    {CORE.whatsappQuick}
                  </a>
                ) : null}
              </li>
            );
          })}
        </ul>
        </>
        )
      )}

      {capped ? (
        <section className={cx(styles.panel, styles.panelBone)} data-testid="capacity">
          <h3 className={styles.sectionTitle}>{CORE.capacityTitle(active, HULC_CORE_TEAM_CAP)}</h3>
          <p className={styles.muted}>{CORE.capacityBody(HULC_CORE_TEAM_CAP - active, HULC_CORE_TEAM_CAP)}</p>
        </section>
      ) : null}
    </section>
  );
}
