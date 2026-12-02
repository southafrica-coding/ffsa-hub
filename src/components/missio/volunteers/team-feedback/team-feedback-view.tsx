"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FeedbackSunday, FeedbackTeam, TeamFeedbackEntry } from "@/lib/missio/volunteers/team-feedback/types";
import {
  HISTORY_EMPTY_BODY,
  HISTORY_EMPTY_TITLE,
  HISTORY_END,
  HISTORY_ERROR,
  HISTORY_LOADING,
  HISTORY_MORE,
  HISTORY_NONE_FOR_TEAM,
  NOT_REMINDABLE,
  PENDING_NOTE,
  RETRY,
  WEEK_EMPTY_BODY,
  WEEK_EMPTY_TITLE,
  WEEK_LOADING,
  pendingLine,
  remindErrorMessage,
  remindHint,
  weekErrorMessage,
} from "./copy";
import {
  answeredOnly,
  fetchEntries,
  HISTORY_EMPTY_WINDOWS_TO_STOP,
  historyWindow,
  type EntriesErrorCode,
  type EntriesResult,
} from "./entries-client";
import { sendRemind } from "./remind-client";
import {
  applyRemindResult,
  initialRemindState,
  isFeatureWide,
  remindDisabled,
  remindLabel,
  type RemindState,
} from "./remind-state";
import styles from "./team-feedback.module.css";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

type WeekPhase =
  | { phase: "loading" }
  | { phase: "ready"; sunday: FeedbackSunday | null }
  | { phase: "error"; code: EntriesErrorCode };

type HistoryPhase =
  | { phase: "idle" }
  | { phase: "loading"; sundays: FeedbackSunday[]; before?: string }
  | { phase: "ready"; sundays: FeedbackSunday[]; nextBefore: string | null }
  | { phase: "error"; sundays: FeedbackSunday[]; before: string };

function weekFrom(result: EntriesResult, serviceDate?: string): WeekPhase {
  if (!result.ok) return { phase: "error", code: result.code };
  const sunday = serviceDate
    ? (result.sundays.find((item) => item.serviceDate === serviceDate) ?? null)
    : (result.sundays[0] ?? null);
  return { phase: "ready", sunday };
}

/**
 * Team feedback, self-contained: this week's teams and Remind, then Past
 * feedback paged in 91-day windows, all from Backend's read path. It knows
 * nothing about the tab host, so it can move into the Sundays module later.
 * `serviceDate` picks a Sunday; without it the route's own "this week" is used.
 */
export function TeamFeedbackView({
  serviceDate,
  initialWeek,
  initialHistory,
  initialRemind = {},
  live = initialWeek === undefined,
  fetchImpl,
  now: fixedNow,
}: {
  serviceDate?: string;
  /** Tests/harness: a fixed GET result for this week (null = still loading). */
  initialWeek?: EntriesResult | null;
  /** Tests/harness: a fixed GET result for the first history window (null = still loading). */
  initialHistory?: EntriesResult | null;
  /** Tests/harness: starting Remind state per team key. */
  initialRemind?: Record<string, RemindState>;
  live?: boolean;
  fetchImpl?: FetchLike;
  /** Tests/harness: pins the clock. */
  now?: Date;
}) {
  const [week, setWeek] = useState<WeekPhase>(() =>
    initialWeek ? weekFrom(initialWeek, serviceDate) : { phase: "loading" },
  );
  const [history, setHistory] = useState<HistoryPhase>(() => {
    if (!initialHistory) return initialHistory === null ? { phase: "loading", sundays: [] } : { phase: "idle" };
    if (!initialHistory.ok) return { phase: "error", sundays: [], before: "" };
    return { phase: "ready", sundays: answeredOnly(initialHistory.sundays), nextBefore: initialHistory.range?.from ?? null };
  });
  const [remind, setRemind] = useState<Record<string, RemindState>>(initialRemind);
  const [clock, setClock] = useState<Date>(() => fixedNow ?? new Date());
  const [teamFilter, setTeamFilter] = useState<string | null>(null);
  const now = fixedNow ?? clock;

  const sunday = week.phase === "ready" ? week.sunday : null;
  const loadedDate = sunday?.serviceDate ?? null;

  // In-flight requests. Everything is aborted on unmount (a path-based tab
  // switch unmounts the panel); a history page is also aborted when the team
  // filter changes, and paging resumes from the same window.
  const inFlight = useRef(new Set<AbortController>());
  const historyRequest = useRef<AbortController | null>(null);
  const track = useCallback(() => {
    const controller = new AbortController();
    inFlight.current.add(controller);
    return controller;
  }, []);
  const settle = useCallback((controller: AbortController) => {
    inFlight.current.delete(controller);
    return !controller.signal.aborted;
  }, []);
  useEffect(() => {
    const pending = inFlight.current;
    return () => {
      for (const controller of pending) controller.abort();
      pending.clear();
    };
  }, []);

  const loadHistory = useCallback(
    async (before: string, keep: FeedbackSunday[], emptyRun = 0): Promise<void> => {
      historyRequest.current?.abort();
      const controller = track();
      historyRequest.current = controller;
      setHistory({ phase: "loading", sundays: keep, before });
      const range = historyWindow(before);
      const result = await fetchEntries(range, fetchImpl, controller.signal);
      if (!settle(controller)) return;
      historyRequest.current = null;
      if (!result.ok) {
        setHistory({ phase: "error", sundays: keep, before });
        return;
      }
      const found = answeredOnly(result.sundays);
      const run = found.length ? 0 : emptyRun + 1;
      // One empty 91-day window doesn't end the paging: the next window is read
      // straight away. Paging stops after HISTORY_EMPTY_WINDOWS_TO_STOP empty
      // windows in a row (about six months with no notes).
      if (run > 0 && run < HISTORY_EMPTY_WINDOWS_TO_STOP) {
        await loadHistory(range.from, keep, run);
        return;
      }
      setHistory({ phase: "ready", sundays: [...keep, ...found], nextBefore: run === 0 ? range.from : null });
    },
    [fetchImpl, track, settle],
  );

  const abortHistoryPage = useCallback(() => {
    const controller = historyRequest.current;
    if (!controller) return;
    controller.abort();
    inFlight.current.delete(controller);
    historyRequest.current = null;
    setHistory((current) =>
      current.phase === "loading" && current.before
        ? { phase: "ready", sundays: current.sundays, nextBefore: current.before }
        : current,
    );
  }, []);

  const chooseTeam = useCallback(
    (value: string | null) => {
      abortHistoryPage();
      setTeamFilter(value);
    },
    [abortHistoryPage],
  );

  const loadWeek = useCallback(async (): Promise<EntriesResult | null> => {
    const controller = track();
    setWeek({ phase: "loading" });
    const result = await fetchEntries(serviceDate ? { sunday: serviceDate } : {}, fetchImpl, controller.signal);
    if (!settle(controller)) return null;
    setWeek(weekFrom(result, serviceDate));
    return result;
  }, [serviceDate, fetchImpl, track, settle]);

  const started = useRef(false);
  useEffect(() => {
    if (!live || started.current) return;
    started.current = true;
    void (async () => {
      const result = await loadWeek();
      if (!result) return;
      const first = result.ok ? (serviceDate ?? result.sundays[0]?.serviceDate) : null;
      if (first) await loadHistory(first, []);
      else if (!result.ok) setHistory({ phase: "idle" });
    })();
    // The unmount cleanup above aborts these reads; let a remount (React
    // Strict Mode in dev) start them again instead of leaving them aborted.
    return () => {
      started.current = false;
    };
  }, [live, loadWeek, loadHistory, serviceDate]);

  // Re-check cooldowns once a minute so "Reminded at …" turns back into "Remind again".
  useEffect(() => {
    if (fixedNow) return;
    const timer = window.setInterval(() => setClock(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, [fixedNow]);

  const featureOff = useMemo(() => Object.values(remind).find(isFeatureWide) ?? null, [remind]);

  function stateFor(team: FeedbackTeam): RemindState {
    if (featureOff) return featureOff;
    return remind[team.key] ?? initialRemindState(team, now);
  }

  async function onRemind(team: FeedbackTeam) {
    if (!loadedDate || !team.teamKey) return;
    setRemind((current) => ({ ...current, [team.key]: { kind: "sending" } }));
    const controller = track();
    const result = await sendRemind({ serviceDate: loadedDate, team: team.teamKey }, fetchImpl, controller.signal);
    if (!settle(controller)) return;
    const next = applyRemindResult(result);
    setRemind((current) => ({ ...current, [team.key]: next }));
    setClock(new Date());
    if (next.kind === "answered" && live) void loadWeek();
  }

  const hasPending = !!sunday && sunday.teams.some((team) => !team.answered);

  return (
    <div className={styles.root} data-testid="team-feedback-panel">
      <section aria-labelledby="team-feedback-week">
        <div className={styles.sectionHead}>
          <h2 id="team-feedback-week">This Sunday</h2>
          <p className={styles.meta}>{weekMeta(week)}</p>
        </div>
        {featureOff && featureOff.kind === "unavailable" && hasPending ? (
          <p className={`${styles.notice} ${styles.unavailableNote}`} role="status" data-testid="remind-unavailable">
            {remindErrorMessage(featureOff.code)}
          </p>
        ) : null}
        <WeekBody
          week={week}
          stateFor={stateFor}
          now={now}
          onRemind={(team) => void onRemind(team)}
          onRetry={() => void loadWeek()}
          remind={remind}
        />
      </section>

      {week.phase === "error" ? null : (
        <History
          history={history}
          teamFilter={teamFilter}
          setTeamFilter={chooseTeam}
          onMore={(before, keep) => void loadHistory(before, keep)}
        />
      )}
    </div>
  );
}

function weekMeta(week: WeekPhase): string {
  if (week.phase !== "ready" || !week.sunday) return "";
  const { teams, serviceDateLabel } = week.sunday;
  if (teams.length === 0) return serviceDateLabel;
  const answered = teams.filter((team) => team.answered).length;
  return `${serviceDateLabel} · ${answered} of ${teams.length} answered`;
}

function WeekBody({
  week,
  stateFor,
  now,
  onRemind,
  onRetry,
  remind,
}: {
  week: WeekPhase;
  stateFor: (team: FeedbackTeam) => RemindState;
  now: Date;
  onRemind: (team: FeedbackTeam) => void;
  onRetry: () => void;
  remind: Record<string, RemindState>;
}) {
  if (week.phase === "loading") {
    return (
      <div data-testid="team-feedback-loading">
        <p className={styles.loading} role="status">
          {WEEK_LOADING}
        </p>
        <div className={styles.teams} aria-hidden="true">
          <div className={styles.skeleton}><span /><span /><span /></div>
          <div className={styles.skeleton}><span /><span /><span /></div>
        </div>
      </div>
    );
  }
  if (week.phase === "error") {
    return (
      <div className={styles.alert} role="alert" data-testid="team-feedback-error">
        <p>{weekErrorMessage(week.code)}</p>
        {week.code === "server_error" || week.code === "network" ? (
          <button type="button" className={styles.retry} onClick={onRetry}>
            {RETRY}
          </button>
        ) : null}
      </div>
    );
  }
  if (!week.sunday || week.sunday.teams.length === 0) {
    return <Empty title={WEEK_EMPTY_TITLE} body={WEEK_EMPTY_BODY} testId="team-feedback-week-empty" />;
  }
  const answered = week.sunday.teams.filter((team) => team.answered);
  const pending = week.sunday.teams.filter((team) => !team.answered);
  return (
    <ul className={styles.teams}>
      {answered.map((team) => (
        <li key={team.key} className={styles.card} data-testid={`week-team-${team.key}`} data-state="answered">
          <TeamHead name={team.displayName} answered />
          {team.entries.map((entry, index) => (
            <Entry key={entry.id ?? index} entry={entry} />
          ))}
        </li>
      ))}
      {pending.map((team) => {
        const flipped = remind[team.key]?.kind === "answered";
        const waiting = pendingLine(team.pending);
        return (
          <li
            key={team.key}
            className={`${styles.card} ${styles.pending}`}
            data-testid={`week-team-${team.key}`}
            data-state={flipped ? "answered" : "pending"}
          >
            <TeamHead name={team.displayName} answered={flipped} />
            {flipped ? (
              <p className={styles.waiting}>This team has already answered. Refresh to see their note.</p>
            ) : (
              <>
                <p className={styles.waiting}>{PENDING_NOTE}</p>
                {waiting ? <p className={styles.who}>{waiting}</p> : null}
                {team.teamKey ? (
                  <RemindControl team={team} state={stateFor(team)} now={now} onRemind={onRemind} />
                ) : (
                  <p className={styles.hint}>{NOT_REMINDABLE}</p>
                )}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function RemindControl({
  team,
  state,
  now,
  onRemind,
}: {
  team: FeedbackTeam;
  state: RemindState;
  now: Date;
  onRemind: (team: FeedbackTeam) => void;
}) {
  // Feature-wide "not on / not available" is said once above the list, not on every card.
  const hint = state.kind === "unavailable" ? null : remindHint(state, now);
  const hintId = `remind-hint-${team.key.replace(/[^a-z0-9-]/gi, "-")}`;
  const tone = state.kind === "error" ? "error" : undefined;
  return (
    <div className={styles.remind}>
      <button
        type="button"
        className={styles.remindButton}
        disabled={remindDisabled(state, now)}
        aria-busy={state.kind === "sending" ? true : undefined}
        aria-describedby={hint ? hintId : undefined}
        aria-label={`${remindLabel(state, now)}: ${team.displayName}`}
        onClick={() => onRemind(team)}
        data-testid={`remind-${team.key}`}
        data-remind-state={state.kind}
      >
        {remindLabel(state, now)}
      </button>
      <p id={hintId} className={styles.hint} data-tone={tone} aria-live="polite">
        {hint ?? ""}
      </p>
    </div>
  );
}

function TeamHead({ name, answered }: { name: string; answered: boolean }) {
  return (
    <div className={styles.head}>
      <p className={styles.team}>{name}</p>
      <span className={answered ? styles.pillAnswered : styles.pillPending}>{answered ? "Answered" : "No answer yet"}</span>
    </div>
  );
}

function Dots({ rating }: { rating: number }) {
  const tone = rating >= 4 ? "ok" : rating === 3 ? "mid" : "low";
  return (
    <span className={styles.dots} aria-hidden="true">
      {[1, 2, 3, 4, 5].map((step) => (
        <span key={step} className={styles.dot} data-on={step <= rating ? "true" : "false"} data-tone={tone} />
      ))}
    </span>
  );
}

function Entry({ entry }: { entry: TeamFeedbackEntry }) {
  const who = [entry.submitterName, entry.position].filter(Boolean).join(" · ");
  const facts: Array<{ label: string; value: string }> = [
    entry.details ? { label: "Details", value: entry.details } : null,
    entry.wentWell ? { label: "Went well", value: entry.wentWell } : null,
    entry.improve ? { label: "Improve", value: entry.improve } : null,
    entry.issues ? { label: "Issues", value: entry.issues } : null,
    entry.celebrateFollowup ? { label: "Celebrate", value: entry.celebrateFollowup } : null,
  ].filter((item): item is { label: string; value: string } => item !== null);
  return (
    <div className={styles.entry}>
      {who ? <p className={styles.who}>{who}</p> : null}
      {entry.rating != null ? (
        <div className={styles.ratingRow}>
          <p className={styles.rating}>Overall {entry.rating}/5</p>
          <Dots rating={entry.rating} />
        </div>
      ) : null}
      {facts.length ? (
        <dl className={styles.facts}>
          {facts.map((item, index) => (
            <Fragment key={`${item.label}-${index}`}>
              <dt>{item.label}</dt>
              <dd>{item.value}</dd>
            </Fragment>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

function Empty({ title, body, testId }: { title: string; body: string; testId: string }) {
  return (
    <div className={styles.empty} data-testid={testId}>
      <div className={styles.emptyIcon} aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <rect x="8" y="3" width="8" height="4" rx="1" />
          <path d="M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
        </svg>
      </div>
      <h3>{title}</h3>
      <p>{body}</p>
    </div>
  );
}

function History({
  history,
  teamFilter,
  setTeamFilter,
  onMore,
}: {
  history: HistoryPhase;
  teamFilter: string | null;
  setTeamFilter: (value: string | null) => void;
  onMore: (before: string, keep: FeedbackSunday[]) => void;
}) {
  const sundays = useMemo(() => (history.phase === "idle" ? [] : history.sundays), [history]);
  const teams = useMemo(() => {
    const counts = new Map<string, { key: string; label: string; count: number }>();
    for (const sunday of sundays) {
      for (const team of sunday.teams) {
        const current = counts.get(team.key) ?? { key: team.key, label: team.displayName, count: 0 };
        current.count += 1;
        counts.set(team.key, current);
      }
    }
    return [...counts.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [sundays]);

  if (history.phase === "idle") return null;

  const visible = sundays
    .map((sunday) => ({ ...sunday, teams: sunday.teams.filter((team) => !teamFilter || team.key === teamFilter) }))
    .filter((sunday) => sunday.teams.length > 0);

  const meta =
    sundays.length === 0
      ? null
      : teamFilter
        ? visible.length === 1
          ? "1 Sunday for this team"
          : `${visible.length} Sundays for this team`
        : sundays.length === 1
          ? "1 earlier Sunday"
          : `${sundays.length} earlier Sundays`;

  const loadingFirst = history.phase === "loading" && sundays.length === 0;
  const failedFirst = history.phase === "error" && sundays.length === 0;

  return (
    <section aria-labelledby="team-feedback-history" data-testid="team-feedback-history">
      <div className={styles.sectionHead}>
        <h2 id="team-feedback-history">Past feedback</h2>
        {meta ? <p className={styles.meta}>{meta}</p> : null}
      </div>
      {loadingFirst ? (
        <p className={styles.loading} role="status" data-testid="team-feedback-history-loading">
          {HISTORY_LOADING}
        </p>
      ) : failedFirst ? (
        <div className={styles.alert} role="alert" data-testid="team-feedback-history-error">
          <p>{HISTORY_ERROR}</p>
          {history.before ? (
            <button type="button" className={styles.retry} onClick={() => onMore(history.before, [])}>
              {RETRY}
            </button>
          ) : null}
        </div>
      ) : sundays.length === 0 ? (
        <Empty title={HISTORY_EMPTY_TITLE} body={HISTORY_EMPTY_BODY} testId="team-feedback-history-empty" />
      ) : (
        <>
          <div className={styles.chips} role="toolbar" aria-label="Filter past feedback by team">
            <button
              type="button"
              className={`${styles.chip} ${styles.filter}`}
              aria-pressed={teamFilter === null}
              onClick={() => setTeamFilter(null)}
            >
              All teams
            </button>
            {teams.map((team) => (
              <button
                key={team.key}
                type="button"
                className={`${styles.chip} ${styles.filter}`}
                aria-pressed={teamFilter === team.key}
                onClick={() => setTeamFilter(teamFilter === team.key ? null : team.key)}
                data-testid={`history-filter-${team.key}`}
              >
                <b>{team.count}</b> {team.label}
              </button>
            ))}
          </div>
          {visible.length === 0 ? <p className={styles.notice}>{HISTORY_NONE_FOR_TEAM}</p> : null}
          {visible.map((sunday) => (
            <section key={sunday.serviceDate} className={styles.sunday} aria-label={sunday.serviceDateLabel}>
              <h3>{sunday.serviceDateLabel}</h3>
              <ul className={styles.teams}>
                {sunday.teams.map((team) => (
                  <li key={team.key} className={styles.card} data-testid={`history-${sunday.serviceDate}-${team.key}`}>
                    <TeamHead name={team.displayName} answered />
                    {team.entries.map((entry, index) => (
                      <Entry key={entry.id ?? index} entry={entry} />
                    ))}
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <div className={styles.more}>
            {history.phase === "loading" ? (
              <p className={styles.loading} role="status">
                {HISTORY_LOADING}
              </p>
            ) : history.phase === "error" ? (
              <>
                <p className={styles.hint} data-tone="error" role="alert">
                  {HISTORY_ERROR}
                </p>
                <button type="button" className={styles.retry} onClick={() => onMore(history.before, sundays)}>
                  {RETRY}
                </button>
              </>
            ) : history.nextBefore ? (
              <button
                type="button"
                className={styles.retry}
                onClick={() => onMore(history.nextBefore as string, sundays)}
                data-testid="team-feedback-history-more"
              >
                {HISTORY_MORE}
              </button>
            ) : (
              <p className={styles.notice}>{HISTORY_END}</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
