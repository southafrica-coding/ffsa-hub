"use client";

import { useState, type FormEvent } from "react";
import type { L10Api } from "./api";
import { formatDay, nameOf, recapSourceName } from "./derive";
import { MEETING_MINUTES, SEGMENTS } from "./segments";
import type { L10Headline, L10Meeting, L10Team } from "./types";
import type { CascadingMessageView, MeetingHistoryItem, MeetingHistoryResponse } from "./v2-types";
import { AutoRecapCard, Empty, Notice, SectionBar, failureCopy } from "./ui";
import { IncomingCascadingList } from "./cascading-section";
import styles from "./l10.module.css";
import v2 from "./l10-v2.module.css";

interface Person {
  id: string;
  name: string;
}

export interface MeetingsPanelProps {
  team: L10Team;
  siblingTeams: L10Team[];
  api: L10Api;
  live: L10Meeting | null;
  startLabel: string;
  starting: boolean;
  onStartOrResume: () => void;
  history: MeetingHistoryResponse | null;
  historyLoading: boolean;
  historyError: { kind: Parameters<typeof failureCopy>[0]; code: string | null } | null;
  loadingMore: boolean;
  onLoadMore: () => void;
  incomingMessages: CascadingMessageView[];
  cascadingSchemaPending: boolean;
  headlines: L10Headline[];
  recaps: L10Headline[];
  people: Person[];
  canEdit: boolean;
  pendingHeadlineId: string | null;
  onDismissHeadline: (id: string) => void;
  onRestoreHeadline: (id: string) => void;
  onHeadlineAdded: () => Promise<void>;
}

function MeetingCard({ item, timezone }: { item: MeetingHistoryItem; timezone: string }) {
  const lowRating = item.average_rating !== null && item.average_rating < 8;
  return (
    <li className={v2.panelCard}>
      <div className={v2.cardHeader}>
        <div className={styles.rowMain}>
          <div className={v2.cardTitle}>{formatDay(Date.parse(item.ended_at), timezone)}</div>
          <div className={v2.cardMeta}>
            {item.duration_minutes != null ? `${item.duration_minutes} min` : "Duration not recorded"} ·{" "}
            {item.attendee_count} {item.attendee_count === 1 ? "attendee" : "attendees"}
          </div>
        </div>
        <span
          className={lowRating ? v2.ratingLow : v2.ratingBadge}
          aria-label={item.average_rating !== null ? `Average rating ${item.average_rating} out of 10` : "Not rated"}
        >
          {item.average_rating !== null ? item.average_rating.toFixed(1) : "—"}
        </span>
      </div>

      <div className={v2.historyMetrics}>
        <span>
          To-dos:{" "}
          {item.todos.completion_percent !== null
            ? `${item.todos.completed}/${item.todos.total} (${item.todos.completion_percent}%)`
            : `${item.todos.completed}/${item.todos.total}`}
        </span>
        <span>Issues solved: {item.issues_solved_count}</span>
        {item.cascading_message_count !== null ? (
          <span>Shared updates: {item.cascading_message_count}</span>
        ) : null}
      </div>
    </li>
  );
}

export function MeetingsPanel({
  team,
  siblingTeams,
  api,
  live,
  startLabel,
  starting,
  onStartOrResume,
  history,
  historyLoading,
  historyError,
  loadingMore,
  onLoadMore,
  incomingMessages,
  cascadingSchemaPending,
  headlines,
  recaps,
  people,
  canEdit,
  pendingHeadlineId,
  onDismissHeadline,
  onRestoreHeadline,
  onHeadlineAdded,
}: MeetingsPanelProps) {
  const [headlineDraft, setHeadlineDraft] = useState("");
  const [addingHeadline, setAddingHeadline] = useState(false);
  const [headlineError, setHeadlineError] = useState<string | null>(null);

  async function addHeadline(event: FormEvent) {
    event.preventDefault();
    const body = headlineDraft.trim();
    if (!body) return;
    setAddingHeadline(true);
    setHeadlineError(null);
    const res = await api.addHeadline(team.id, { body });
    setAddingHeadline(false);
    if (!res.ok) {
      setHeadlineError(failureCopy(res.kind, res.code));
      return;
    }
    setHeadlineDraft("");
    await onHeadlineAdded();
  }

  const summary = history?.summary ?? null;
  const pastMeetings = history?.meetings ?? [];

  return (
    <section aria-label="Weekly L10 meetings">
      <SectionBar id="meetings" title="Weekly L10 meetings" meta={`${MEETING_MINUTES} min · ${SEGMENTS.length} steps`} />
      <p className={v2.helper}>
        A structured weekly check-in to review numbers, quarterly goals, to-dos, and solve issues together — then rate the meeting 1–10.
      </p>

      {canEdit ? (
        <div className={v2.panelCard}>
          <div className={v2.cardHeader}>
            <div className={styles.rowMain}>
              <div className={v2.cardTitle}>{live ? "Meeting in progress" : "Ready for this week's check-in"}</div>
              <div className={v2.cardMeta}>
                {SEGMENTS.map((s) => s.label).join(" · ")}
              </div>
            </div>
          </div>
          <div className={v2.actionRow}>
            <button
              type="button"
              className={live ? styles.btnYellow : styles.btnPrimary}
              onClick={onStartOrResume}
              disabled={starting}
            >
              {starting ? "Starting…" : startLabel}
            </button>
          </div>
        </div>
      ) : null}

      {summary && summary.meetings_counted > 0 ? (
        <div className={v2.summaryStrip} aria-label="Meeting history summary">
          <div className={v2.kpiCell}>
            <div className={v2.kpiNum}>
              {summary.average_rating !== null ? summary.average_rating.toFixed(1) : "—"}
            </div>
            <div className={v2.kpiLabel}>Avg rating</div>
          </div>
          <div className={v2.kpiCell}>
            <div className={v2.kpiNum}>
              {summary.todo_completion_percent !== null ? `${summary.todo_completion_percent}%` : "—"}
            </div>
            <div className={v2.kpiLabel}>To-dos done</div>
          </div>
          <div className={v2.kpiCell}>
            <div className={v2.kpiNum}>{summary.issues_solved}</div>
            <div className={v2.kpiLabel}>Issues solved</div>
          </div>
          <div className={v2.kpiCell}>
            <div className={v2.kpiNum}>{summary.meetings_counted}</div>
            <div className={v2.kpiLabel}>Meetings held</div>
          </div>
        </div>
      ) : null}

      <SectionBar title="Past meetings" meta={history ? `${history.pagination.total} total` : undefined} />
      {historyError ? <Notice>{failureCopy(historyError.kind, historyError.code)}</Notice> : null}

      {historyLoading && pastMeetings.length === 0 ? (
        <div className={v2.stack} aria-label="Loading meeting history">
          <div className={v2.skeletonCard}>
            <div className={v2.skeletonBar} />
            <div className={v2.skeletonBarShort} />
          </div>
        </div>
      ) : pastMeetings.length === 0 ? (
        <Empty>No completed weekly meetings yet. Ratings and recaps appear here once your first meeting ends.</Empty>
      ) : (
        <>
          <ul className={v2.stack}>
            {pastMeetings.map((item) => (
              <MeetingCard key={item.id} item={item} timezone={team.meeting_timezone} />
            ))}
          </ul>
          {history?.pagination.has_more ? (
            <div className={v2.actionRow}>
              <button type="button" className={styles.btn} onClick={onLoadMore} disabled={loadingMore}>
                {loadingMore ? "Loading…" : "Load older meetings"}
              </button>
            </div>
          ) : null}
        </>
      )}

      <SectionBar title="Updates from other teams" meta={cascadingSchemaPending ? undefined : `${incomingMessages.length}`} />
      <p className={v2.helper}>
        Cascading messages sent to this department or base-wide from other teams&apos; L10 meetings.
      </p>
      {cascadingSchemaPending ? (
        <div className={v2.softNotice} role="status">
          Cross-team cascading messages aren&apos;t turned on yet in this environment.
        </div>
      ) : (
        <IncomingCascadingList
          messages={incomingMessages}
          timezone={team.meeting_timezone}
          emptyCopy="No updates from other teams yet."
        />
      )}

      <SectionBar id="headlines" title="Team headlines" meta={`${headlines.length + recaps.length}`} />
      <p className={v2.helper}>
        Quick wins, staff news, or key announcements to share at the start of the weekly meeting.
      </p>

      {canEdit ? (
        <form className={v2.inlineForm} onSubmit={(e) => void addHeadline(e)}>
          <div className={v2.formRow}>
            <label className="sr-only" htmlFor="l10-new-headline">
              Add a headline
            </label>
            <input
              id="l10-new-headline"
              className={v2.field}
              placeholder="Share a win or team update…"
              value={headlineDraft}
              onChange={(e) => setHeadlineDraft(e.target.value)}
              maxLength={500}
            />
            <button type="submit" className={styles.btnPrimary} disabled={addingHeadline || !headlineDraft.trim()}>
              {addingHeadline ? "Adding…" : "Add headline"}
            </button>
          </div>
        </form>
      ) : null}
      {headlineError ? <Notice>{headlineError}</Notice> : null}

      {recaps.map((headline) => (
        <AutoRecapCard
          key={headline.id}
          headline={headline}
          sourceTeamName={recapSourceName(headline, team, siblingTeams)}
          onDismiss={() => onDismissHeadline(headline.id)}
          onRestore={() => onRestoreHeadline(headline.id)}
          pending={pendingHeadlineId === headline.id}
        />
      ))}

      {headlines.length === 0 && recaps.length === 0 ? (
        <Empty>No headlines yet.</Empty>
      ) : headlines.length > 0 ? (
        <ul className={styles.list}>
          {headlines.map((headline) => (
            <li key={headline.id} className={styles.row}>
              <div className={styles.rowMain}>
                <div className={styles.rowWrap}>{headline.body}</div>
                <div className={styles.rowMeta}>
                  {nameOf(headline.author_id, people) ?? "Team"} ·{" "}
                  {formatDay(Date.parse(headline.created_at), team.meeting_timezone)}
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
