"use client";

import { useState, type FormEvent } from "react";
import type { L10Api } from "./api";
import { formatDueDay, nameOf } from "./derive";

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}
import type { L10Todo } from "./types";
import { Checkbox, Empty, Notice, SectionBar, failureCopy } from "./ui";
import styles from "./l10.module.css";
import v2 from "./l10-v2.module.css";

interface Person {
  id: string;
  name: string;
}

export interface TodosPanelProps {
  teamId: string;
  api: L10Api;
  todos: L10Todo[];
  people: Person[];
  today: string;
  canEdit: boolean;
  onToggleTodo: (id: string, done: boolean) => Promise<void>;
  pendingTodoId: string | null;
  onChanged: () => Promise<void>;
}

export function TodosPanel({
  teamId,
  api,
  todos,
  people,
  today,
  canEdit,
  onToggleTodo,
  pendingTodoId,
  onChanged,
}: TodosPanelProps) {
  const [title, setTitle] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [dueOn, setDueOn] = useState(() => addDaysIso(today, 7));
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openTodos = todos.filter((t) => !t.done);
  const doneTodos = todos.filter((t) => t.done);
  const completionPct = todos.length > 0 ? Math.round((doneTodos.length / todos.length) * 100) : null;

  async function addTodo(event: FormEvent) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    setAdding(true);
    setError(null);
    const res = await api.addTodo(teamId, {
      title: trimmed,
      owner_id: ownerId || null,
      due_on: dueOn || null,
    });
    setAdding(false);
    if (!res.ok) {
      setError(failureCopy(res.kind, res.code));
      return;
    }
    setTitle("");
    await onChanged();
  }

  return (
    <section aria-label="7-day To-Dos">
      <SectionBar
        id="todos"
        title="7-day To-Dos"
        meta={
          completionPct !== null
            ? `${openTodos.length} open · ${completionPct}% done`
            : `${openTodos.length} open`
        }
      />
      <p className={v2.helper}>
        Short-term action items due within the week. Aim for 90% or more completed before the next weekly meeting.
      </p>

      {canEdit ? (
        <form className={v2.inlineForm} onSubmit={(e) => void addTodo(e)}>
          <div className={v2.formRow}>
            <label className="sr-only" htmlFor="l10-new-todo">
              New 7-day to-do
            </label>
            <input
              id="l10-new-todo"
              className={v2.field}
              placeholder="Add a 7-day action item…"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={500}
            />
            {people.length > 0 ? (
              <>
                <label className="sr-only" htmlFor="l10-todo-owner">
                  To-do owner
                </label>
                <select
                  id="l10-todo-owner"
                  className={v2.select}
                  value={ownerId}
                  onChange={(e) => setOwnerId(e.target.value)}
                >
                  <option value="">Assign owner…</option>
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </>
            ) : null}
            <label className="sr-only" htmlFor="l10-todo-due">
              Due date
            </label>
            <input
              id="l10-todo-due"
              type="date"
              className={v2.field}
              value={dueOn}
              onChange={(e) => setDueOn(e.target.value)}
            />
            <button type="submit" className={styles.btnPrimary} disabled={adding || !title.trim()}>
              {adding ? "Adding…" : "Add to-do"}
            </button>
          </div>
        </form>
      ) : null}

      {error ? <Notice>{error}</Notice> : null}

      {openTodos.length === 0 ? (
        <Empty>All clear — no open 7-day to-dos right now.</Empty>
      ) : (
        <ul className={styles.list}>
          {openTodos.map((todo) => {
            const overdue = todo.due_on != null && todo.due_on < today;
            return (
              <li key={todo.id} className={`${styles.row} ${overdue ? styles.rowOff : ""}`}>
                <Checkbox
                  checked={false}
                  label={`Mark "${todo.title}" done`}
                  disabled={!canEdit || pendingTodoId === todo.id}
                  onToggle={() => void onToggleTodo(todo.id, true)}
                />
                <div className={styles.rowMain}>
                  <div className={styles.rowWrap}>{todo.title}</div>
                  <div className={`${styles.rowMeta} ${v2.metaWrap}`}>
                    <span>{nameOf(todo.owner_id, people) ?? "No owner"}</span>
                    {todo.due_on ? <span className={v2.metaDue}>Due {formatDueDay(todo.due_on)}</span> : null}
                  </div>
                </div>
                {overdue ? (
                  <div className={styles.rowEnd}>
                    <span className={styles.tagOff}>Overdue</span>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {doneTodos.length > 0 ? (
        <details className="mt-4">
          <summary className={v2.detailsSummary}>
            <span>Completed ({doneTodos.length})</span>
            <span className={v2.toggleHint}>
              <span className={v2.whenClosed}>Show</span>
              <span className={v2.whenOpen}>Hide</span>
            </span>
          </summary>
          <ul className={styles.list}>
            {doneTodos.map((todo) => (
              <li key={todo.id} className={`${styles.row} ${styles.rowDone}`}>
                <Checkbox
                  checked={true}
                  label={`Mark "${todo.title}" not done`}
                  disabled={!canEdit || pendingTodoId === todo.id}
                  onToggle={() => void onToggleTodo(todo.id, false)}
                />
                <div className={styles.rowMain}>
                  <div className={styles.rowTitle}>{todo.title}</div>
                  <div className={`${styles.rowMeta} ${v2.metaWrap}`}>
                    <span>{nameOf(todo.owner_id, people) ?? "No owner"}</span>
                    {todo.due_on ? <span className={v2.metaDue}>Due {formatDueDay(todo.due_on)}</span> : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
