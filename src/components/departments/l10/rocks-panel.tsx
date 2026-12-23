"use client";

import { useState, type FormEvent } from "react";
import { formatDueDay, nameOf } from "./derive";
import type { L10Rock } from "./types";
import type { L10RockMilestone, RockWithMilestones } from "./v2-types";
import { isSchemaPending, V2_CODE_COPY, type L10V2Api } from "./v2-api";
import { Checkbox, Empty, Notice, SectionBar, failureCopy } from "./ui";
import { rockTag } from "./rock-tag";
import styles from "./l10.module.css";
import v2 from "./l10-v2.module.css";

interface Person {
  id: string;
  name: string;
}

export interface RocksPanelProps {
  teamId: string;
  v2Api: L10V2Api;
  fallbackRocks: L10Rock[];
  rocksWithMilestones: RockWithMilestones[] | null;
  loading: boolean;
  schemaPending: boolean;
  error: { kind: Parameters<typeof failureCopy>[0]; code: string | null } | null;
  people: Person[];
  canEdit: boolean;
  quarter: string | null;
  onRefresh: () => Promise<void>;
}

export function RocksPanel({
  teamId,
  v2Api,
  fallbackRocks,
  rocksWithMilestones,
  loading,
  schemaPending,
  error,
  people,
  canEdit,
  quarter,
  onRefresh,
}: RocksPanelProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [draftTitle, setDraftTitle] = useState<Record<string, string>>({});
  const [draftDue, setDraftDue] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const items: RockWithMilestones[] =
    rocksWithMilestones ??
    fallbackRocks.map((r) => ({
      rock: {
        id: r.id,
        team_id: teamId,
        quarter: r.quarter,
        title: r.title,
        owner_user_id: r.owner_user_id,
        status: r.status,
        due_on: r.due_on,
      },
      milestones: [],
      progress: { completedCount: 0, totalCount: 0, percentComplete: 0 },
    }));

  const onTrackCount = items.filter((item) => item.rock.status !== "off_track").length;

  async function toggleMilestone(rockId: string, milestone: L10RockMilestone) {
    setBusyKey(`toggle:${milestone.id}`);
    setActionError(null);
    const res = await v2Api.updateRockMilestone(teamId, rockId, milestone.id, { done: !milestone.done });
    setBusyKey(null);
    if (!res.ok) {
      setActionError(isSchemaPending(res) ? V2_CODE_COPY[res.code!] : failureCopy(res.kind, res.code));
      return;
    }
    await onRefresh();
  }

  async function addMilestone(event: FormEvent, rockId: string) {
    event.preventDefault();
    const title = (draftTitle[rockId] ?? "").trim();
    if (!title) return;
    const due = (draftDue[rockId] ?? "").trim() || null;
    setBusyKey(`add:${rockId}`);
    setActionError(null);
    const res = await v2Api.createRockMilestone(teamId, rockId, { title, due_on: due });
    setBusyKey(null);
    if (!res.ok) {
      setActionError(isSchemaPending(res) ? V2_CODE_COPY[res.code!] : failureCopy(res.kind, res.code));
      return;
    }
    setDraftTitle((prev) => ({ ...prev, [rockId]: "" }));
    setDraftDue((prev) => ({ ...prev, [rockId]: "" }));
    await onRefresh();
  }

  async function removeMilestone(rockId: string, milestoneId: string) {
    setBusyKey(`del:${milestoneId}`);
    setActionError(null);
    const res = await v2Api.deleteRockMilestone(teamId, rockId, milestoneId);
    setBusyKey(null);
    if (!res.ok) {
      setActionError(isSchemaPending(res) ? V2_CODE_COPY[res.code!] : failureCopy(res.kind, res.code));
      return;
    }
    await onRefresh();
  }

  return (
    <section aria-label="Quarterly goals (Rocks)">
      <SectionBar
        id="rocks"
        title="Quarterly goals (Rocks)"
        meta={`${onTrackCount}/${items.length} on track${quarter ? ` · ${quarter}` : ""}`}
      />
      <p className={v2.helper}>
        Your team&apos;s top 90-day priorities. Break each goal into milestones so everyone can see progress week by week.
      </p>

      {schemaPending ? (
        <div className={v2.softNotice} role="status">
          Milestones aren&apos;t turned on yet in this environment — your quarterly goals still show as usual.
        </div>
      ) : null}

      {error && !schemaPending ? <Notice>{failureCopy(error.kind, error.code)}</Notice> : null}
      {actionError ? <Notice>{actionError}</Notice> : null}

      {loading && items.length === 0 ? (
        <div className={v2.stack} aria-label="Loading quarterly goals">
          <div className={v2.skeletonCard}>
            <div className={v2.skeletonBar} />
            <div className={v2.skeletonBarShort} />
          </div>
          <div className={v2.skeletonCard}>
            <div className={v2.skeletonBar} />
            <div className={v2.skeletonBarShort} />
          </div>
        </div>
      ) : items.length === 0 ? (
        <Empty>No quarterly goals yet for this quarter.</Empty>
      ) : (
        <ul className={v2.stack}>
          {items.map(({ rock, milestones, progress }) => {
            const isOpen = expanded[rock.id] ?? milestones.length > 0;
            const ownerName = nameOf(rock.owner_user_id, people) ?? "No owner";
            const status = rock.status === "off_track" || rock.status === "done" ? rock.status : "on_track";
            return (
              <li
                key={rock.id}
                className={rock.status === "off_track" ? v2.panelCardOff : v2.panelCard}
              >
                <div className={v2.cardHeader}>
                  <div className={styles.rowMain}>
                    <div className={v2.cardTitle}>{rock.title}</div>
                    <div className={v2.cardMeta}>
                      {ownerName}
                      {rock.due_on ? ` · due ${formatDueDay(rock.due_on)}` : ""}
                      {rock.quarter ? ` · ${rock.quarter}` : ""}
                    </div>
                  </div>
                  <div className={styles.rowEnd}>{rockTag({ status })}</div>
                </div>

                {!schemaPending ? (
                  <>
                    <div className={v2.progressRow}>
                      <span>
                        Milestones · {progress.completedCount}/{progress.totalCount} done
                      </span>
                      <span>{progress.percentComplete}%</span>
                    </div>
                    <div
                      className={v2.progressTrack}
                      role="progressbar"
                      aria-valuenow={progress.percentComplete}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`${rock.title} milestone progress`}
                    >
                      <div className={v2.progressFill} style={{ width: `${progress.percentComplete}%` }} />
                    </div>

                    <div className={v2.actionRow}>
                      <button
                        type="button"
                        className={v2.pill}
                        aria-expanded={isOpen}
                        onClick={() => setExpanded((prev) => ({ ...prev, [rock.id]: !isOpen }))}
                      >
                        {isOpen ? "Hide milestones" : `Milestones (${milestones.length})`}
                      </button>
                    </div>

                    {isOpen ? (
                      <>
                        {milestones.length === 0 ? (
                          <p className={styles.empty}>No milestones yet. Add the first step below.</p>
                        ) : (
                          <ul className={v2.milestoneList}>
                            {milestones.map((m) => (
                              <li key={m.id} className={v2.milestoneRow}>
                                <Checkbox
                                  checked={m.done}
                                  label={m.done ? `Mark "${m.title}" not done` : `Mark "${m.title}" done`}
                                  disabled={!canEdit || busyKey === `toggle:${m.id}`}
                                  onToggle={() => void toggleMilestone(rock.id, m)}
                                />
                                <div className={styles.rowMain}>
                                  <div className={m.done ? v2.milestoneDone : styles.rowWrap}>{m.title}</div>
                                  {m.due_on ? (
                                    <div className={v2.cardMeta}>Due {formatDueDay(m.due_on)}</div>
                                  ) : null}
                                </div>
                                {canEdit ? (
                                  <button
                                    type="button"
                                    className={v2.iconBtn}
                                    aria-label={`Delete milestone "${m.title}"`}
                                    disabled={busyKey === `del:${m.id}`}
                                    onClick={() => void removeMilestone(rock.id, m.id)}
                                  >
                                    Remove
                                  </button>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        )}

                        {canEdit ? (
                          <form className={v2.inlineForm} onSubmit={(e) => void addMilestone(e, rock.id)}>
                            <div className={v2.formRow}>
                              <label className="sr-only" htmlFor={`ms-title-${rock.id}`}>
                                New milestone for {rock.title}
                              </label>
                              <input
                                id={`ms-title-${rock.id}`}
                                className={v2.field}
                                placeholder="Add a milestone…"
                                value={draftTitle[rock.id] ?? ""}
                                onChange={(e) =>
                                  setDraftTitle((prev) => ({ ...prev, [rock.id]: e.target.value }))
                                }
                                maxLength={200}
                              />
                              <label className="sr-only" htmlFor={`ms-due-${rock.id}`}>
                                Milestone due date
                              </label>
                              <input
                                id={`ms-due-${rock.id}`}
                                type="date"
                                className={v2.field}
                                value={draftDue[rock.id] ?? ""}
                                onChange={(e) =>
                                  setDraftDue((prev) => ({ ...prev, [rock.id]: e.target.value }))
                                }
                              />
                              <button
                                type="submit"
                                className={styles.btnPrimary}
                                disabled={busyKey === `add:${rock.id}` || !(draftTitle[rock.id] ?? "").trim()}
                              >
                                {busyKey === `add:${rock.id}` ? "Adding…" : "Add milestone"}
                              </button>
                            </div>
                          </form>
                        ) : null}
                      </>
                    ) : null}
                  </>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
