"use client";

import { useState, type FormEvent } from "react";
import type { L10Api } from "./api";
import { nameOf } from "./derive";

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}
import type { L10Issue } from "./types";
import { Empty, Notice, SectionBar, failureCopy } from "./ui";
import styles from "./l10.module.css";
import v2 from "./l10-v2.module.css";

interface Person {
  id: string;
  name: string;
}

export interface IssuesPanelProps {
  teamId: string;
  api: L10Api;
  issues: L10Issue[];
  people: Person[];
  today: string;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}

export function IssuesPanel({ teamId, api, issues, people, today, canEdit, onChanged }: IssuesPanelProps) {
  const [filter, setFilter] = useState<"open" | "solved">("open");
  const [title, setTitle] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const openIssues = issues
    .filter((i) => i.status !== "solved")
    .sort((a, b) => (a.priority ?? 9) - (b.priority ?? 9));
  const solvedIssues = issues.filter((i) => i.status === "solved");
  const visible = filter === "open" ? openIssues : solvedIssues;

  async function addIssue(event: FormEvent) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    setBusyKey("add");
    setError(null);
    const res = await api.addIssue(teamId, {
      title: trimmed,
      owner_id: ownerId || null,
    });
    setBusyKey(null);
    if (!res.ok) {
      setError(failureCopy(res.kind, res.code));
      return;
    }
    setTitle("");
    setOwnerId("");
    await onChanged();
  }

  async function setRank(issue: L10Issue, rank: number) {
    const next = issue.priority === rank ? null : rank;
    setBusyKey(`rank:${issue.id}`);
    setError(null);
    const res = await api.updateIssue(teamId, issue.id, { priority: next });
    setBusyKey(null);
    if (!res.ok) {
      setError(failureCopy(res.kind, res.code));
      return;
    }
    await onChanged();
  }

  async function solveToTodo(issue: L10Issue) {
    setBusyKey(`solve:${issue.id}`);
    setError(null);
    const todoRes = await api.addTodo(teamId, {
      title: issue.title,
      owner_id: issue.owner_id,
      due_on: addDaysIso(today, 7),
    });
    if (!todoRes.ok) {
      setBusyKey(null);
      setError(failureCopy(todoRes.kind, todoRes.code));
      return;
    }
    const issueRes = await api.updateIssue(teamId, issue.id, { status: "solved" });
    setBusyKey(null);
    if (!issueRes.ok) {
      setError(failureCopy(issueRes.kind, issueRes.code));
      return;
    }
    await onChanged();
  }

  async function dropIssue(issue: L10Issue) {
    setBusyKey(`drop:${issue.id}`);
    setError(null);
    const res = await api.deleteIssue(teamId, issue.id);
    setBusyKey(null);
    if (!res.ok) {
      setError(failureCopy(res.kind, res.code));
      return;
    }
    await onChanged();
  }

  return (
    <section aria-label="Issues to solve (IDS)">
      <SectionBar id="issues" title="Issues to solve (IDS)" meta={`${openIssues.length} open`} />
      <p className={v2.helper}>
        Identify, Discuss, and Solve blockers together. Rank your top 3 so the team tackles the most important issues first.
      </p>

      <div className={v2.filterBar}>
        <div className={v2.pillGroup} role="group" aria-label="Filter issues">
          <button
            type="button"
            className={filter === "open" ? v2.pillActive : v2.pill}
            aria-pressed={filter === "open"}
            onClick={() => setFilter("open")}
          >
            Open ({openIssues.length})
          </button>
          <button
            type="button"
            className={filter === "solved" ? v2.pillActive : v2.pill}
            aria-pressed={filter === "solved"}
            onClick={() => setFilter("solved")}
          >
            Solved ({solvedIssues.length})
          </button>
        </div>
      </div>

      {canEdit ? (
        <form className={v2.inlineForm} onSubmit={(e) => void addIssue(e)}>
          <div className={v2.formRow}>
            <label className="sr-only" htmlFor="l10-new-issue">
              Add an issue to solve
            </label>
            <input
              id="l10-new-issue"
              className={v2.field}
              placeholder="Raise an issue or blocker…"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={500}
            />
            {people.length > 0 ? (
              <>
                <label className="sr-only" htmlFor="l10-issue-owner">
                  Issue owner
                </label>
                <select
                  id="l10-issue-owner"
                  className={v2.select}
                  value={ownerId}
                  onChange={(e) => setOwnerId(e.target.value)}
                >
                  <option value="">Any team member</option>
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </>
            ) : null}
            <button type="submit" className={styles.btnPrimary} disabled={busyKey === "add" || !title.trim()}>
              {busyKey === "add" ? "Adding…" : "Add issue"}
            </button>
          </div>
        </form>
      ) : null}

      {error ? <Notice>{error}</Notice> : null}

      {visible.length === 0 ? (
        <Empty>{filter === "open" ? "No open issues. Add one above when something needs solving." : "No solved issues yet."}</Empty>
      ) : (
        <ul className={v2.stack}>
          {visible.map((issue) => {
            const busy = busyKey === `rank:${issue.id}` || busyKey === `solve:${issue.id}` || busyKey === `drop:${issue.id}`;
            return (
              <li key={issue.id} className={v2.panelCard}>
                <div className={v2.cardHeader}>
                  <div className={styles.rowMain}>
                    <div className={v2.cardTitle}>{issue.title}</div>
                    <div className={v2.cardMeta}>
                      {nameOf(issue.owner_id, people) ?? "Raised by the team"}
                      {issue.status === "discussed" ? " · kept from last week" : ""}
                      {issue.status === "solved" ? " · solved" : ""}
                    </div>
                  </div>
                  {issue.priority != null ? (
                    <span className={styles.tagSolved}>#{issue.priority}</span>
                  ) : null}
                </div>

                {canEdit && issue.status !== "solved" ? (
                  <div className={v2.actionRow}>
                    <span className={styles.rankGroup} role="group" aria-label={`Priority for ${issue.title}`}>
                      {[1, 2, 3].map((rank) => {
                        const on = issue.priority === rank;
                        return (
                          <button
                            key={rank}
                            type="button"
                            className={on ? styles.rankOn : styles.rankBtn}
                            aria-pressed={on}
                            disabled={busy}
                            onClick={() => void setRank(issue, rank)}
                          >
                            {rank}
                          </button>
                        );
                      })}
                    </span>
                    <button
                      type="button"
                      className={styles.btnPrimary}
                      disabled={busy}
                      onClick={() => void solveToTodo(issue)}
                    >
                      Solved → to-do
                    </button>
                    <button
                      type="button"
                      className={styles.btnDanger}
                      disabled={busy}
                      onClick={() => void dropIssue(issue)}
                    >
                      Drop
                    </button>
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
