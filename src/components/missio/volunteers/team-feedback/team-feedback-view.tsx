"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { teamAnswerFacts } from "@/components/missio/sunday-feedback/debrief";
import { isTeamKind } from "@/lib/missio/volunteers/team-feedback/team-key";
import type {
  HistorySunday,
  TeamFeedbackEntry,
  TeamFeedbackPageData,
  WeekTeam,
} from "@/lib/missio/volunteers/team-feedback/types";
import {
  HISTORY_EMPTY_BODY,
  HISTORY_EMPTY_TITLE,
  HISTORY_ERROR,
  HISTORY_NONE_FOR_TEAM,
  PENDING_NOTE,
  RETRY,
  WEEK_EMPTY_BODY,
  WEEK_EMPTY_TITLE,
  WEEK_LOADING,
  remindErrorMessage,
  remindHint,
  weekErrorMessage,
} from "./copy";
import { sendRemind } from "./remind-client";
import {
  applyRemindResult,
  initialRemindState,
  isFeatureWide,
  remindDisabled,
  remindLabel,
  type RemindState,
} from "./remind-state";
import { fetchWeek, type WeekErrorCode, type WeekResult } from "./week-client";
import styles from "./team-feedback.module.css";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

type WeekPhase =
  | { phase: "loading" }
  | { phase: "ready"; teams: WeekTeam[] }
  | { phase: "error"; code: WeekErrorCode };

function fromResult(result: WeekResult): WeekPhase {
  return result.ok ? { phase: "ready", teams: result.teams } : { phase: "error", code: result.code };
}

/**
 * Team feedback, self-contained: this week's teams (Backend's GET, fetched here),
 * Remind on pending teams, and Past feedback. No knowledge of the tab host, so it
 * can move to another tabbed module later. Server data comes from
 * TeamFeedbackPanel (team-feedback-panel.tsx) or, in tests/harness, from props.
 */
export function TeamFeedbackView({
  serviceDate,
  serviceDateLabel,
  history,
  initialWeek = null,
  initialRemind = {},
  live = initialWeek == null,
  fetchImpl,
  now: fixedNow,
}: TeamFeedbackPageData & {
  /** Server- or harness-provided week. When set and `live` is false, nothing is fetched. */
  initialWeek?: WeekResult | null;
  /** Starting Remind state per team key (tests and the screenshot harness). */
  initialRemind?: Record<string, RemindState>;
  live?: boolean;
  fetchImpl?: FetchLike;
  /** Pins the clock (tests and the harness). */
  now?: Date;
}) {
  const [week, setWeek] = useState<WeekPhase>(initialWeek ? fromResult(initialWeek) : { phase: "loading" });
  const [remind, setRemind] = useState<Record<string, RemindState>>(initialRemind);
  const [clock, setClock] = useState<Date>(() => fixedNow ?? new Date());
  const [teamFilter, setTeamFilter] = useState<string | null>(null);
  const now = fixedNow ?? clock;

  const load = useCallback(async () => {
    setWeek({ phase: "loading" });
    setWeek(fromResult(await fetchWeek(serviceDate, fetchImpl)));
  }, [serviceDate, fetchImpl]);

  useEffect(() => {
    if (!live) return;
    void load();
  }, [live, load]);

  // Re-check cooldowns once a minute so "Reminded at …" turns back into "Remind again".
  useEffect(() => {
    if (fixedNow) return;
    const timer = window.setInterval(() => setClock(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, [fixedNow]);

  const featureOff = useMemo(() => Object.values(remind).find(isFeatureWide) ?? null, [remind]);

  function stateFor(team: WeekTeam): RemindState {
    if (featureOff) return featureOff;
    return remind[team.teamKey] ?? initialRemindState(team, now);
  }

  async function onRemind(team: WeekTeam) {
    setRemind((current) => ({ ...current, [team.teamKey]: { kind: "sending" } }));
    const result = await sendRemind({ serviceDate: serviceDate, team: team.teamKey }, fetchImpl);
    const next = applyRemindResult(result);
    setRemind((current) => ({ ...current, [team.teamKey]: next }));
    setClock(new Date());
    if (next.kind === "answered" && live) void load();
  }

  return (
    <div className={styles.root} data-testid="team-feedback-panel">
      <section aria-labelledby="team-feedback-week">
        <div className={styles.sectionHead}>
          <h2 id="team-feedback-week">This week</h2>
          <p className={styles.meta}>{weekMeta(serviceDateLabel, week)}</p>
        </div>
        {featureOff && featureOff.kind === "unavailable" && week.phase === "ready" && week.teams.some((team) => !team.answered) ? (
          <p className={`${styles.notice} ${styles.unavailableNote}`} role="status" data-testid="remind-unavailable">
            {remindErrorMessage(featureOff.code)}
          </p>
        ) : null}
        <WeekBody
          week={week}
          stateFor={stateFor}
          now={now}
          onRemind={(team) => void onRemind(team)}
          onRetry={() => void load()}
          answeredOverride={remind}
        />
      </section>

      <History history={history} teamFilter={teamFilter} setTeamFilter={setTeamFilter} />
    </div>
  );
}

function weekMeta(label: string, week: WeekPhase): string {
  if (week.phase !== "ready" || week.teams.length === 0) return label;
  const answered = week.teams.filter((team) => team.answered).length;
  return `${label} · ${answered} of ${week.teams.length} answered`;
}

function WeekBody({
  week,
  stateFor,
  now,
  onRemind,
  onRetry,
  answeredOverride,
}: {
  week: WeekPhase;
  stateFor: (team: WeekTeam) => RemindState;
  now: Date;
  onRemind: (team: WeekTeam) => void;
  onRetry: () => void;
  answeredOverride: Record<string, RemindState>;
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
  if (week.teams.length === 0) {
    return <Empty title={WEEK_EMPTY_TITLE} body={WEEK_EMPTY_BODY} testId="team-feedback-week-empty" />;
  }
  const answered = week.teams.filter((team) => team.answered);
  const pending = week.teams.filter((team) => !team.answered);
  return (
    <ul className={styles.teams}>
      {answered.map((team) => (
        <li key={team.teamKey} className={styles.card} data-testid={`week-team-${team.teamKey}`} data-state="answered">
          <TeamHead name={team.displayName} answered />
          {team.entries.map((entry, index) => (
            <Entry key={index} entry={entry} teamKey={team.teamKey} />
          ))}
        </li>
      ))}
      {pending.map((team) => {
        const state = stateFor(team);
        const flipped = answeredOverride[team.teamKey]?.kind === "answered";
        return (
          <li
            key={team.teamKey}
            className={`${styles.card} ${styles.pending}`}
            data-testid={`week-team-${team.teamKey}`}
            data-state={flipped ? "answered" : "pending"}
          >
            <TeamHead name={team.displayName} answered={flipped} />
            {flipped ? (
              <p className={styles.waiting}>This team has already answered. Refresh to see their note.</p>
            ) : (
              <>
                <p className={styles.waiting}>{PENDING_NOTE}</p>
                <RemindControl team={team} state={state} now={now} onRemind={onRemind} />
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
  team: WeekTeam;
  state: RemindState;
  now: Date;
  onRemind: (team: WeekTeam) => void;
}) {
  // Feature-wide "not on / not available" is said once above the list, not on every card.
  const hint = state.kind === "unavailable" ? null : remindHint(state, now);
  const hintId = `remind-hint-${team.teamKey.replace(/[^a-z0-9-]/gi, "-")}`;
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
        data-testid={`remind-${team.teamKey}`}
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

function Entry({ entry, teamKey }: { entry: TeamFeedbackEntry; teamKey: string }) {
  const who = [entry.submitterName, entry.position].filter(Boolean).join(" · ");
  const answers = teamAnswerFacts(entry.teamAnswers, isTeamKind(teamKey) ? teamKey : null);
  // The team's own 1–5 answer is shown as the Overall row with dots, not twice.
  const ratingFact = answers.find((item) => item.label === "Rating") ?? null;
  const factRating = ratingFact ? Number.parseInt(ratingFact.value, 10) : null;
  const overall = entry.rating ?? (factRating != null && Number.isFinite(factRating) ? factRating : null);
  const extras = answers
    .filter((item) => !(item === ratingFact && factRating === overall))
    .map((item) => (item === ratingFact ? { ...item, label: "Team rating" } : item));
  const facts: Array<{ label: string; value: string }> = [
    entry.wentWell ? { label: "Went well", value: entry.wentWell } : null,
    entry.improve ? { label: "Improve", value: entry.improve } : null,
    entry.issues ? { label: "Issues", value: entry.issues } : null,
    entry.celebrateFollowup ? { label: "Celebrate", value: entry.celebrateFollowup } : null,
    ...extras,
  ].filter((item): item is { label: string; value: string } => item !== null);
  return (
    <div className={styles.entry}>
      {who ? <p className={styles.who}>{who}</p> : null}
      {overall != null ? (
        <div className={styles.ratingRow}>
          <p className={styles.rating}>Overall {overall}/5</p>
          <Dots rating={overall} />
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
}: {
  history: TeamFeedbackPageData["history"];
  teamFilter: string | null;
  setTeamFilter: (value: string | null) => void;
}) {
  const sundays = useMemo<HistorySunday[]>(() => (history.status === "ok" ? history.sundays : []), [history]);
  const teams = useMemo(() => {
    const counts = new Map<string, { key: string; label: string; count: number }>();
    for (const sunday of sundays) {
      for (const team of sunday.teams) {
        const current = counts.get(team.teamKey) ?? { key: team.teamKey, label: team.displayName, count: 0 };
        current.count += 1;
        counts.set(team.teamKey, current);
      }
    }
    return [...counts.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [sundays]);

  const visible = sundays
    .map((sunday) => ({ ...sunday, teams: sunday.teams.filter((team) => !teamFilter || team.teamKey === teamFilter) }))
    .filter((sunday) => sunday.teams.length > 0);

  const meta =
    history.status !== "ok" || sundays.length === 0
      ? null
      : teamFilter
        ? visible.length === 1
          ? "1 Sunday for this team"
          : `${visible.length} Sundays for this team`
        : sundays.length === 1
          ? "1 earlier Sunday"
          : `${sundays.length} earlier Sundays`;

  return (
    <section aria-labelledby="team-feedback-history" data-testid="team-feedback-history">
      <div className={styles.sectionHead}>
        <h2 id="team-feedback-history">Past feedback</h2>
        {meta ? <p className={styles.meta}>{meta}</p> : null}
      </div>
      {history.status === "error" ? (
        <div className={styles.alert} role="alert">
          <p>{HISTORY_ERROR}</p>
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
                  <li key={team.teamKey} className={styles.card} data-testid={`history-${sunday.serviceDate}-${team.teamKey}`}>
                    <TeamHead name={team.displayName} answered />
                    {team.entries.map((entry, index) => (
                      <Entry key={index} entry={entry} teamKey={team.teamKey} />
                    ))}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </section>
  );
}
