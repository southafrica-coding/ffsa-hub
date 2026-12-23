"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createL10Api, l10Pages, L10_MEETING_ALREADY_OPEN, type FailureKind } from "./api";
import { createL10V2Api, isSchemaPending } from "./v2-api";
import {
  formatHm,
  formatMeasure,
  isAutoHeadline,
  measureStatus,
  membersAsPeople,
  nextMeetingStart,
  recapHeadlines,
  runningMeetingOf,
  scheduleLabel,
  scoreRows,
  todayIn,
  visibleHeadlines,
} from "./derive";
import { MEETING_MINUTES, SEGMENTS } from "./segments";
import type { L10Headline, L10Team, L10TeamDetail } from "./types";
import type {
  CascadingMessageView,
  MeetingHistoryResponse,
  RockWithMilestones,
  ScorecardHistoryResponse,
} from "./v2-types";
import { Avatar, BackLink, Masthead, Notice, TeamNotFound, failureCopy, useNow } from "./ui";
import { RocksPanel } from "./rocks-panel";
import { ScorecardPanel } from "./scorecard-panel";
import { IssuesPanel } from "./issues-panel";
import { TodosPanel } from "./todos-panel";
import { MeetingsPanel } from "./meetings-panel";
import styles from "./l10.module.css";
import v2 from "./l10-v2.module.css";

export { rockTag } from "./rock-tag";

export type L10TabId = "rocks" | "scorecard" | "issues" | "todos" | "meetings";

const VALID_TABS: readonly L10TabId[] = ["rocks", "scorecard", "issues", "todos", "meetings"];

type Load = { state: "loading" } | { state: "failed"; kind: FailureKind } | { state: "ready"; detail: L10TeamDetail };

type AsyncError = { kind: FailureKind; code: string | null } | null;

/** Reads ?tab= from the URL. Only called after mount, so server and first client render agree. */
export function tabFromSearch(search: string): L10TabId | null {
  const tab = new URLSearchParams(search).get("tab");
  return tab && (VALID_TABS as readonly string[]).includes(tab) ? (tab as L10TabId) : null;
}

export function TeamView({ slug, departmentName, teamId }: { slug: string; departmentName: string; teamId: string }) {
  const api = useMemo(() => createL10Api(slug), [slug]);
  const v2Api = useMemo(() => createL10V2Api(slug), [slug]);
  const pages = l10Pages(slug);
  const router = useRouter();
  const now = useNow(30_000);

  // Always start on "rocks" (same on server and client), then apply a ?tab= deep link after mount.
  const [activeTab, setActiveTab] = useState<L10TabId>("rocks");
  useEffect(() => {
    const fromUrl = tabFromSearch(window.location.search);
    if (fromUrl) setActiveTab(fromUrl);
  }, []);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<FailureKind | null>(null);
  const [problemCode, setProblemCode] = useState<string | null>(null);
  const [joinMeetingId, setJoinMeetingId] = useState<string | null>(null);
  const [pendingTodo, setPendingTodo] = useState<string | null>(null);
  const [pendingHeadline, setPendingHeadline] = useState<string | null>(null);
  const [siblingTeams, setSiblingTeams] = useState<L10Team[]>([]);

  // L10 v2 state
  const [rocksWithMilestones, setRocksWithMilestones] = useState<RockWithMilestones[] | null>(null);
  const [rocksQuarter, setRocksQuarter] = useState<string | null>(null);
  const [rocksLoading, setRocksLoading] = useState(true);
  const [rocksSchemaPending, setRocksSchemaPending] = useState(false);
  const [rocksError, setRocksError] = useState<AsyncError>(null);

  const [weeksWindow, setWeeksWindow] = useState<4 | 8 | 13>(13);
  const [scorecardHistory, setScorecardHistory] = useState<ScorecardHistoryResponse | null>(null);
  const [scorecardLoading, setScorecardLoading] = useState(true);
  const [scorecardError, setScorecardError] = useState<AsyncError>(null);

  const [meetingHistory, setMeetingHistory] = useState<MeetingHistoryResponse | null>(null);
  const [meetingHistoryLoading, setMeetingHistoryLoading] = useState(true);
  const [meetingHistoryError, setMeetingHistoryError] = useState<AsyncError>(null);
  const [loadingMoreMeetings, setLoadingMoreMeetings] = useState(false);

  const [incomingMessages, setIncomingMessages] = useState<CascadingMessageView[]>([]);
  const [cascadingSchemaPending, setCascadingSchemaPending] = useState(false);

  const refreshCore = useCallback(async () => {
    const [result, list] = await Promise.all([api.getTeam(teamId), api.listTeams()]);
    if (list.ok) setSiblingTeams(list.data.teams);
    setLoad(result.ok ? { state: "ready", detail: result.data } : { state: "failed", kind: result.kind });
    return result;
  }, [api, teamId]);

  const refreshRocks = useCallback(async () => {
    setRocksLoading(true);
    const res = await v2Api.getTeamRocksWithMilestones(teamId);
    setRocksLoading(false);
    if (!res.ok) {
      if (isSchemaPending(res)) {
        setRocksSchemaPending(true);
        setRocksError(null);
      } else {
        setRocksError({ kind: res.kind, code: res.code });
      }
      return;
    }
    setRocksSchemaPending(false);
    setRocksError(null);
    setRocksQuarter(res.data.quarter);
    setRocksWithMilestones(res.data.rocks);
  }, [v2Api, teamId]);

  const refreshScorecard = useCallback(
    async (weeks: 4 | 8 | 13 = weeksWindow) => {
      setScorecardLoading(true);
      const res = await v2Api.getScorecardHistory(teamId, { weeks });
      setScorecardLoading(false);
      if (!res.ok) {
        setScorecardError({ kind: res.kind, code: res.code });
        return;
      }
      setScorecardError(null);
      setScorecardHistory(res.data);
    },
    [v2Api, teamId, weeksWindow]
  );

  const refreshMeetingsAndCascading = useCallback(async () => {
    setMeetingHistoryLoading(true);
    const [hist, incoming] = await Promise.all([
      v2Api.getMeetingHistory(teamId, { limit: 10 }),
      v2Api.listDepartmentCascadingMessages({ limit: 20 }),
    ]);
    setMeetingHistoryLoading(false);
    if (!hist.ok) {
      setMeetingHistoryError({ kind: hist.kind, code: hist.code });
    } else {
      setMeetingHistoryError(null);
      setMeetingHistory(hist.data);
    }
    if (!incoming.ok) {
      if (isSchemaPending(incoming)) setCascadingSchemaPending(true);
    } else {
      setCascadingSchemaPending(false);
      setIncomingMessages(incoming.data.cascading_messages);
    }
  }, [v2Api, teamId]);

  useEffect(() => {
    void Promise.all([refreshCore(), refreshRocks(), refreshMeetingsAndCascading()]);
  }, [refreshCore, refreshRocks, refreshMeetingsAndCascading]);

  useEffect(() => {
    void refreshScorecard(weeksWindow);
  }, [refreshScorecard, weeksWindow]);

  async function loadMoreMeetings() {
    const cursor = meetingHistory?.pagination.next_cursor;
    if (!cursor) return;
    setLoadingMoreMeetings(true);
    const res = await v2Api.getMeetingHistory(teamId, { limit: 10, cursor });
    setLoadingMoreMeetings(false);
    if (!res.ok) {
      setMeetingHistoryError({ kind: res.kind, code: res.code });
      return;
    }
    setMeetingHistory((prev) =>
      prev
        ? {
            ...res.data,
            meetings: [...prev.meetings, ...res.data.meetings],
          }
        : res.data
    );
  }

  function selectTab(tab: L10TabId) {
    setActiveTab(tab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", tab);
      window.history.replaceState(null, "", url.toString());
    }
  }

  if (load.state !== "ready") {
    if (load.state === "failed" && load.kind === "not_found") {
      return <TeamNotFound href={pages.teams} />;
    }
    return (
      <div className={`${styles.root} ${v2.pageWide}`}>
        <BackLink href={pages.teams}>{departmentName} · L10</BackLink>
        {load.state === "loading" ? (
          <div className={v2.stack} aria-label="Loading L10 team">
            <div className={v2.skeletonCard}>
              <div className={v2.skeletonBar} />
              <div className={v2.skeletonBarShort} />
            </div>
            <div className={v2.skeletonCard}>
              <div className={v2.skeletonBar} />
              <div className={v2.skeletonBarShort} />
            </div>
          </div>
        ) : (
          <Notice>{failureCopy(load.kind)}</Notice>
        )}
      </div>
    );
  }

  const { detail } = load;
  const { team } = detail;
  // Fail closed: until the API confirms access, show read-only.
  const canEdit = detail.access?.canEdit === true;
  const people = membersAsPeople(detail.members);
  const live = runningMeetingOf(detail);
  const start = nextMeetingStart(team, now);
  const schedule = scheduleLabel(team);
  const today = todayIn(now, team.meeting_timezone);
  const openTodos = detail.todos.filter((todo) => !todo.done);
  const openIssues = detail.issues.filter((issue) => issue.status !== "solved");
  const recaps = recapHeadlines(detail.headlines);
  const headlines = visibleHeadlines(detail.headlines).filter((h) => !isAutoHeadline(h));
  const rocksOnTrack = detail.rocks.filter((r) => r.status !== "off_track").length;
  const scorecardOnTrack = scorecardHistory
    ? scorecardHistory.measurables.filter((m) => m.current.status === "on_track").length
    : null;
  const scorecardTotal = scorecardHistory ? scorecardHistory.measurables.length : detail.measurables.length;

  function applyHeadline(id: string, headline: L10Headline | undefined, dismissedAt: string | null) {
    setLoad((prev) =>
      prev.state === "ready"
        ? {
            state: "ready",
            detail: {
              ...prev.detail,
              headlines: prev.detail.headlines.map((row) =>
                row.id === id ? { ...row, ...headline, dismissed_at: dismissedAt } : row
              ),
            },
          }
        : prev
    );
  }

  async function dismissHeadline(id: string) {
    setPendingHeadline(id);
    setProblem(null);
    setProblemCode(null);
    const result = await api.dismissHeadline(teamId, id);
    setPendingHeadline(null);
    if (!result.ok) {
      setProblem(result.kind);
      setProblemCode(result.code);
      return;
    }
    applyHeadline(id, result.data.headline, result.data.headline?.dismissed_at ?? new Date().toISOString());
  }

  async function restoreHeadline(id: string) {
    setPendingHeadline(id);
    setProblem(null);
    setProblemCode(null);
    const result = await api.restoreHeadline(teamId, id);
    setPendingHeadline(null);
    if (!result.ok) {
      setProblem(result.kind);
      setProblemCode(result.code);
      return;
    }
    applyHeadline(id, result.data.headline, null);
  }

  async function startOrResume() {
    if (live) {
      router.push(pages.meeting(teamId, live.id));
      return;
    }
    setBusy(true);
    setProblem(null);
    setProblemCode(null);
    setJoinMeetingId(null);
    const result = await api.startMeeting(teamId);
    if (result.ok && result.data?.meeting?.id) {
      router.push(pages.meeting(teamId, result.data.meeting.id));
      return;
    }
    setBusy(false);
    if (!result.ok) {
      setProblem(result.kind);
      setProblemCode(result.code);
      if (result.code === L10_MEETING_ALREADY_OPEN) {
        let openId = result.meetingId;
        if (!openId) {
          const again = await refreshCore();
          openId = again.ok ? runningMeetingOf(again.data)?.id ?? null : null;
        }
        setJoinMeetingId(openId);
      }
      return;
    }
    setProblem("error");
  }

  async function toggleTodo(id: string, done: boolean) {
    setPendingTodo(id);
    const result = await api.setTodoDone(teamId, id, done);
    setPendingTodo(null);
    if (!result.ok) {
      setProblem(result.kind);
      setProblemCode(result.code);
      return;
    }
    setLoad((prev) =>
      prev.state === "ready"
        ? {
            state: "ready",
            detail: {
              ...prev.detail,
              todos: prev.detail.todos.map((todo) =>
                todo.id === id ? (result.data?.todo ?? { ...todo, done, done_at: done ? new Date().toISOString() : null }) : todo
              ),
            },
          }
        : prev
    );
  }

  const startLabel = live
    ? "Resume meeting →"
    : start != null
      ? `Start meeting · ${formatHm(start, team.meeting_timezone)}`
      : "Start weekly meeting";

  const tabs: Array<{ id: L10TabId; label: string; count: string; spanMobile?: boolean }> = [
    { id: "rocks", label: "Goals (Rocks)", count: `${rocksOnTrack}/${detail.rocks.length} on track` },
    {
      id: "scorecard",
      label: "Scorecard",
      count: scorecardOnTrack !== null ? `${scorecardOnTrack}/${scorecardTotal} hit` : `${scorecardTotal} metrics`,
    },
    { id: "issues", label: "Issues (IDS)", count: `${openIssues.length} open` },
    { id: "todos", label: "To-Dos", count: `${openTodos.length} open` },
    {
      id: "meetings",
      label: "Meetings",
      count: meetingHistory ? `${meetingHistory.pagination.total} past` : "Check-ins",
      spanMobile: true,
    },
  ];

  return (
    <div className={`${styles.root} ${v2.pageWide}`}>
      <BackLink href={pages.teams}>All teams</BackLink>
      <Masthead
        title={team.name}
        context={
          <>
            <span>{departmentName} · Weekly L10</span>
            {schedule ? <span>{schedule}</span> : null}
          </>
        }
      >
        {people.length > 0 ? (
          <ul className={styles.avatars} aria-label="People on this team">
            {people.map((person) => (
              <li key={person.id}>
                <Avatar name={person.name} />
                <span className="sr-only">{person.name}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </Masthead>

      {canEdit ? (
        <div className={styles.startRow}>
          <button type="button" className={live ? styles.btnYellow : styles.btnPrimary} onClick={startOrResume} disabled={busy}>
            {busy ? "Starting…" : startLabel}
          </button>
          <span className={styles.mono}>
            {MEETING_MINUTES} min · {SEGMENTS.length} steps
          </span>
        </div>
      ) : null}

      {problem ? <Notice>{failureCopy(problem, problemCode)}</Notice> : null}
      {joinMeetingId ? (
        <p className={styles.joinOpen}>
          <Link href={pages.meeting(teamId, joinMeetingId)} className={styles.btnYellow}>
            Join the open meeting
          </Link>
        </p>
      ) : null}

      <div className={v2.tabBar} role="tablist" aria-label="L10 sections">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`${active ? v2.tabActive : v2.tab} ${tab.spanMobile ? v2.tabSpanMobile : ""}`}
              onClick={() => selectTab(tab.id)}
            >
              <span className={v2.tabLabel}>{tab.label}</span>
              <span className={v2.tabCount}>{tab.count}</span>
            </button>
          );
        })}
      </div>

      <div role="tabpanel">
        {activeTab === "rocks" ? (
          <RocksPanel
            teamId={teamId}
            v2Api={v2Api}
            fallbackRocks={detail.rocks}
            rocksWithMilestones={rocksWithMilestones}
            loading={rocksLoading}
            schemaPending={rocksSchemaPending}
            error={rocksError}
            people={people}
            canEdit={canEdit}
            quarter={rocksQuarter ?? detail.quarter ?? null}
            onRefresh={refreshRocks}
          />
        ) : null}

        {activeTab === "scorecard" ? (
          <ScorecardPanel
            teamId={teamId}
            api={api}
            v2Api={v2Api}
            measurableValues={detail.measurable_values}
            history={scorecardHistory}
            weeksWindow={weeksWindow}
            onChangeWindow={setWeeksWindow}
            loading={scorecardLoading}
            error={scorecardError}
            canEdit={canEdit}
            onValueRecorded={async () => {
              await Promise.all([refreshScorecard(weeksWindow), refreshCore()]);
            }}
          />
        ) : null}

        {activeTab === "issues" ? (
          <IssuesPanel
            teamId={teamId}
            api={api}
            issues={detail.issues}
            people={people}
            today={today}
            canEdit={canEdit}
            onChanged={async () => {
              await refreshCore();
            }}
          />
        ) : null}

        {activeTab === "todos" ? (
          <TodosPanel
            teamId={teamId}
            api={api}
            todos={detail.todos}
            people={people}
            today={today}
            canEdit={canEdit}
            onToggleTodo={toggleTodo}
            pendingTodoId={pendingTodo}
            onChanged={async () => {
              await refreshCore();
            }}
          />
        ) : null}

        {activeTab === "meetings" ? (
          <MeetingsPanel
            team={team}
            siblingTeams={siblingTeams}
            api={api}
            live={live}
            startLabel={startLabel}
            starting={busy}
            onStartOrResume={() => void startOrResume()}
            history={meetingHistory}
            historyLoading={meetingHistoryLoading}
            historyError={meetingHistoryError}
            loadingMore={loadingMoreMeetings}
            onLoadMore={() => void loadMoreMeetings()}
            incomingMessages={incomingMessages}
            cascadingSchemaPending={cascadingSchemaPending}
            headlines={headlines}
            recaps={recaps}
            people={people}
            canEdit={canEdit}
            pendingHeadlineId={pendingHeadline}
            onDismissHeadline={(id) => void dismissHeadline(id)}
            onRestoreHeadline={(id) => void restoreHeadline(id)}
            onHeadlineAdded={async () => {
              await refreshCore();
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

export function Trend({ row }: { row: ReturnType<typeof scoreRows>[number] }) {
  return (
    <div className={styles.trend} aria-label="Last 4 weeks">
      {row.trend.map((value, index) => (
        <span
          key={index}
          className={`${styles.trendCell} ${measureStatus(row.measurable, value) === "off" ? styles.trendOff : ""}`}
        >
          {formatMeasure(row.measurable, value)}
        </span>
      ))}
    </div>
  );
}
