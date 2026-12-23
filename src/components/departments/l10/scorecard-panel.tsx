"use client";

import { useState, type FormEvent } from "react";
import type { L10Api } from "./api";
import type { L10V2Api } from "./v2-api";
import { planScorecardWrite } from "./scorecard-write";
import type { L10MeasurableValue } from "./types";
import { formatDueDay, formatMeasure, goalLabel } from "./derive";
import type { ScorecardHistoryMeasurable, ScorecardHistoryResponse, ScorecardStatus } from "./v2-types";
import { Empty, Notice, SectionBar, failureCopy } from "./ui";
import styles from "./l10.module.css";
import v2 from "./l10-v2.module.css";

const WINDOWS = [4, 8, 13] as const;

export interface ScorecardPanelProps {
  teamId: string;
  api: L10Api;
  v2Api: L10V2Api;
  /** Team detail measurable_values (carry the row id) used to PATCH an existing week. */
  measurableValues: L10MeasurableValue[];
  history: ScorecardHistoryResponse | null;
  weeksWindow: 4 | 8 | 13;
  onChangeWindow: (weeks: 4 | 8 | 13) => void;
  loading: boolean;
  error: { kind: Parameters<typeof failureCopy>[0]; code: string | null } | null;
  canEdit: boolean;
  onValueRecorded: () => Promise<void>;
}

function statusBadge(status: ScorecardStatus) {
  if (status === "on_track") return <span className={styles.tagOn}>On track</span>;
  if (status === "off_track") return <span className={styles.tagOff}>Off track</span>;
  if (status === "no_goal") return <span className={styles.tag}>Logged</span>;
  return <span className={styles.tagQuiet}>Not entered</span>;
}

function trendLabel(trend: ScorecardHistoryMeasurable["stats"]["trend"], change: number | null) {
  if (!trend || change === null) return "No trend yet";
  if (trend === "flat") return "Flat vs prior";
  const sign = change > 0 ? "+" : "";
  return `${trend === "up" ? "↑" : "↓"} ${sign}${change} vs prior`;
}

function Sparkline({ values }: { values: (number | null)[] }) {
  const numeric = values.filter((v): v is number => v !== null);
  if (numeric.length < 2) return null;
  const min = Math.min(...numeric);
  const max = Math.max(...numeric);
  const span = max - min || 1;
  const width = 260;
  const height = 34;
  const step = values.length > 1 ? width / (values.length - 1) : width;

  const points: string[] = [];
  values.forEach((v, idx) => {
    if (v === null) return;
    const x = Math.round(idx * step * 10) / 10;
    const y = Math.round((height - 4 - ((v - min) / span) * (height - 8)) * 10) / 10;
    points.push(`${x},${y}`);
  });

  if (points.length < 2) return null;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-9 w-full"
      role="img"
      aria-label="Weekly trend sparkline"
      preserveAspectRatio="none"
    >
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        points={points.join(" ")}
      />
    </svg>
  );
}

export function ScorecardPanel({
  teamId,
  api,
  v2Api,
  measurableValues,
  history,
  weeksWindow,
  onChangeWindow,
  loading,
  error,
  canEdit,
  onValueRecorded,
}: ScorecardPanelProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftValue, setDraftValue] = useState("");
  const [draftNote, setDraftNote] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const measurables = history?.measurables ?? [];
  const currentWeek = history?.current_week ?? null;

  function openEntry(m: ScorecardHistoryMeasurable) {
    setEditingId(m.id);
    setDraftValue(m.current.value === null ? "" : String(m.current.value));
    setDraftNote(m.current.note ?? "");
    setSaveError(null);
  }

  /** POST a new week, or PATCH the existing row when this week already has one. */
  async function saveWeek(m: ScorecardHistoryMeasurable, value: number | null, note?: string | null) {
    const plan = planScorecardWrite(measurableValues, {
      measurable_id: m.id,
      week_start: currentWeek ?? "",
      value,
      ...(note !== undefined ? { note } : {}),
    });
    if (plan.method === "PATCH") return v2Api.updateMeasurableValue(teamId, plan.id, plan.body);
    return api.addMeasurableValue(teamId, plan.body);
  }

  async function submitValue(event: FormEvent, m: ScorecardHistoryMeasurable) {
    event.preventDefault();
    if (!currentWeek) return;
    const raw = draftValue.trim();
    const numeric = raw === "" ? null : Number(raw);
    if (raw !== "" && !Number.isFinite(numeric)) {
      setSaveError("Enter a valid number.");
      return;
    }
    setSavingId(m.id);
    setSaveError(null);
    const res = await saveWeek(m, numeric, draftNote.trim() || null);
    setSavingId(null);
    if (!res.ok) {
      setSaveError(failureCopy(res.kind, res.code));
      return;
    }
    setEditingId(null);
    await onValueRecorded();
  }

  async function quickYesNo(m: ScorecardHistoryMeasurable, val: 1 | 0) {
    if (!currentWeek) return;
    setSavingId(m.id);
    setSaveError(null);
    const res = await saveWeek(m, val);
    setSavingId(null);
    if (!res.ok) {
      setSaveError(failureCopy(res.kind, res.code));
      return;
    }
    setEditingId(null);
    await onValueRecorded();
  }

  return (
    <section aria-label="Weekly numbers (Scorecard)">
      <SectionBar
        id="scorecard"
        title="Weekly numbers (Scorecard)"
        meta={currentWeek ? `Week of ${formatDueDay(currentWeek)}` : `${weeksWindow}-week view`}
      />
      <p className={v2.helper}>
        Track key weekly numbers against their target so the team can spot trends early and solve dips before they grow.
      </p>

      <div className={v2.filterBar}>
        <div className={v2.pillGroup} role="group" aria-label="Scorecard time window">
          {WINDOWS.map((w) => (
            <button
              key={w}
              type="button"
              className={weeksWindow === w ? v2.pillActive : v2.pill}
              aria-pressed={weeksWindow === w}
              onClick={() => onChangeWindow(w)}
            >
              {w} weeks
            </button>
          ))}
        </div>
        {history ? (
          <span className={styles.mono}>
            {measurables.length} {measurables.length === 1 ? "metric" : "metrics"}
          </span>
        ) : null}
      </div>

      {error ? <Notice>{failureCopy(error.kind, error.code)}</Notice> : null}
      {saveError ? <Notice>{saveError}</Notice> : null}

      {loading && measurables.length === 0 ? (
        <div className={v2.stack} aria-label="Loading weekly numbers">
          <div className={v2.skeletonCard}>
            <div className={v2.skeletonBar} />
            <div className={v2.skeletonBarShort} />
          </div>
          <div className={v2.skeletonCard}>
            <div className={v2.skeletonBar} />
            <div className={v2.skeletonBarShort} />
          </div>
        </div>
      ) : measurables.length === 0 ? (
        <Empty>No weekly metrics set up for this team yet.</Empty>
      ) : (
        <ul className={v2.stack}>
          {measurables.map((m) => {
            const isEditing = editingId === m.id;
            const isExpanded = expandedId === m.id;
            const measureRef = { id: m.id, title: m.title, owner_id: m.owner?.id ?? null, unit: m.unit, goal_value: m.goal_value, goal_direction: m.goal_direction, sort_order: 0, is_active: m.is_active };
            return (
              <li
                key={m.id}
                className={m.current.status === "off_track" ? v2.panelCardOff : v2.panelCard}
              >
                <div className={v2.scoreTop}>
                  <div className={styles.rowMain}>
                    <div className={v2.cardTitle}>{m.title}</div>
                    <div className={v2.cardMeta}>
                      {m.owner?.name ?? "No owner"} · goal {goalLabel(measureRef)}
                    </div>
                  </div>
                  <div className={styles.rowEnd}>
                    {m.current.value !== null ? (
                      <span
                        className={`${styles.value} ${m.current.status === "off_track" ? styles.valueOff : ""}`}
                      >
                        {formatMeasure(measureRef, m.current.value)}
                      </span>
                    ) : null}
                    {statusBadge(m.current.status)}
                  </div>
                </div>

                <div className={v2.scoreStatRow}>
                  <span>
                    Hit rate: {m.stats.hit_rate_percent !== null ? `${m.stats.hit_rate_percent}%` : "—"}
                  </span>
                  <span>
                    {m.stats.on_track_count}/{m.stats.entered_count} on track
                  </span>
                  <span>{trendLabel(m.stats.trend, m.stats.change)}</span>
                </div>

                <div className={v2.sparkWrap}>
                  <Sparkline values={m.sparkline} />
                  <div
                    className={v2.weekDotsCompact}
                    style={{ gridTemplateColumns: `repeat(${Math.max(1, m.entries.length)}, minmax(0, 1fr))` }}
                    aria-label={`${m.entries.length}-week status history for ${m.title}`}
                  >
                    {m.entries.map((entry) => {
                      const barClass =
                        entry.status === "on_track"
                          ? v2.weekBarOn
                          : entry.status === "off_track"
                            ? v2.weekBarOff
                            : entry.status === "no_goal"
                              ? v2.weekBarNeutral
                              : v2.weekBar;
                      const valText =
                        entry.value === null ? "Not entered" : formatMeasure(measureRef, entry.value);
                      return (
                        <div
                          key={entry.week_start}
                          className={v2.weekCell}
                          title={`Week of ${formatDueDay(entry.week_start)}: ${valText}`}
                        >
                          <span className={barClass} />
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className={v2.actionRow}>
                  {canEdit ? (
                    <button
                      type="button"
                      className={isEditing ? styles.btnPrimary : styles.btn}
                      onClick={() => (isEditing ? setEditingId(null) : openEntry(m))}
                    >
                      {isEditing ? "Cancel" : m.current.value === null ? "Enter this week" : "Update this week"}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={v2.pill}
                    aria-expanded={isExpanded}
                    onClick={() => setExpandedId(isExpanded ? null : m.id)}
                  >
                    {isExpanded ? "Hide weeks" : `All ${m.entries.length} weeks`}
                  </button>
                </div>

                {isEditing && canEdit ? (
                  <form className={v2.inlineForm} onSubmit={(e) => void submitValue(e, m)}>
                    {m.unit === "yes_no" ? (
                      <div className={v2.formRow}>
                        <button
                          type="button"
                          className={styles.btnPrimary}
                          disabled={savingId === m.id}
                          onClick={() => void quickYesNo(m, 1)}
                        >
                          Yes
                        </button>
                        <button
                          type="button"
                          className={styles.btn}
                          disabled={savingId === m.id}
                          onClick={() => void quickYesNo(m, 0)}
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <div className={v2.formRow}>
                        <label className="sr-only" htmlFor={`sc-val-${m.id}`}>
                          Value for {m.title}
                        </label>
                        <input
                          id={`sc-val-${m.id}`}
                          type="number"
                          step="any"
                          inputMode="decimal"
                          className={v2.field}
                          placeholder={`Value (${m.unit})`}
                          value={draftValue}
                          onChange={(e) => setDraftValue(e.target.value)}
                        />
                        <label className="sr-only" htmlFor={`sc-note-${m.id}`}>
                          Optional note
                        </label>
                        <input
                          id={`sc-note-${m.id}`}
                          className={v2.field}
                          placeholder="Optional note…"
                          value={draftNote}
                          onChange={(e) => setDraftNote(e.target.value)}
                          maxLength={240}
                        />
                        <button type="submit" className={styles.btnPrimary} disabled={savingId === m.id}>
                          {savingId === m.id ? "Saving…" : "Save"}
                        </button>
                      </div>
                    )}
                  </form>
                ) : null}

                {isExpanded ? (
                  <div className={v2.weekScroll}>
                    <table className={v2.weekTable}>
                      <thead>
                        <tr>
                          <th>Week</th>
                          <th>Value</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...m.entries].reverse().map((entry) => (
                          <tr key={entry.week_start}>
                            <td>{formatDueDay(entry.week_start)}</td>
                            <td>{entry.value === null ? "—" : formatMeasure(measureRef, entry.value)}</td>
                            <td>{statusBadge(entry.status)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
