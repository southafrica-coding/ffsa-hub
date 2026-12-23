"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { formatDay } from "./derive";
import { isSchemaPending, V2_CODE_COPY, type L10V2Api } from "./v2-api";
import {
  L10_CASCADING_MESSAGE_MAX,
  type CascadingMessageView,
  type DepartmentTargetOption,
} from "./v2-types";
import { Empty, Notice, failureCopy } from "./ui";
import styles from "./l10.module.css";
import v2 from "./l10-v2.module.css";

export function IncomingCascadingList({
  messages,
  timezone,
  emptyCopy = "No cross-team messages yet.",
}: {
  messages: CascadingMessageView[];
  timezone: string;
  emptyCopy?: string;
}) {
  if (messages.length === 0) return <Empty>{emptyCopy}</Empty>;
  return (
    <ul className={v2.stack}>
      {messages.map((msg) => (
        <li key={msg.id} className={v2.panelCard}>
          <div className={v2.cardHeader}>
            <div className={styles.rowMain}>
              <div className={v2.cardMeta}>
                From {msg.from_team?.name ?? "another team"} · {formatDay(Date.parse(msg.created_at), timezone)}
              </div>
            </div>
            {msg.base_wide ? (
              <span className={v2.badgeYellow}>Base-wide</span>
            ) : msg.target_department ? (
              <span className={styles.tag}>{msg.target_department.name}</span>
            ) : null}
          </div>
          <p className={v2.cascadeMessage}>{msg.message}</p>
        </li>
      ))}
    </ul>
  );
}

export interface MeetingCascadingComposerProps {
  teamId: string;
  meetingId: string;
  v2Api: L10V2Api;
  viewerId: string;
  canEdit: boolean;
  canManage: boolean;
  timezone: string;
  /** Active departments ({ id, slug, name }); GET /api/departments has no ids, so these come from the server page. */
  departments: DepartmentTargetOption[];
}

export function MeetingCascadingComposer({
  teamId,
  meetingId,
  v2Api,
  viewerId,
  canEdit,
  canManage,
  timezone,
  departments,
}: MeetingCascadingComposerProps) {
  const [messages, setMessages] = useState<CascadingMessageView[]>([]);
  const [targetDeptId, setTargetDeptId] = useState<string>("");
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [schemaPending, setSchemaPending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await v2Api.listMeetingCascadingMessages(teamId, meetingId);
    setLoading(false);
    if (!res.ok) {
      if (isSchemaPending(res)) {
        setSchemaPending(true);
        return;
      }
      setError(failureCopy(res.kind, res.code));
      return;
    }
    setSchemaPending(false);
    setMessages(res.data.cascading_messages);
  }, [v2Api, teamId, meetingId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function addMessage(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setSaving(true);
    setError(null);
    const res = await v2Api.createMeetingCascadingMessages(teamId, meetingId, {
      target_department_id: targetDeptId || null,
      message: text,
    });
    setSaving(false);
    if (!res.ok) {
      setError(isSchemaPending(res) ? V2_CODE_COPY[res.code!] : failureCopy(res.kind, res.code));
      return;
    }
    setDraft("");
    setMessages((prev) => [...res.data.cascading_messages, ...prev]);
  }

  async function deleteMsg(id: string) {
    setDeletingId(id);
    setError(null);
    const res = await v2Api.deleteMeetingCascadingMessage(teamId, meetingId, id);
    setDeletingId(null);
    if (!res.ok) {
      setError(isSchemaPending(res) ? V2_CODE_COPY[res.code!] : failureCopy(res.kind, res.code));
      return;
    }
    setMessages((prev) => prev.filter((m) => m.id !== id));
  }

  return (
    <section className="mt-6" aria-label="Cascading messages">
      <div className={styles.groupHead}>
        <span>Share with other teams (Cascading messages)</span>
        <span>{messages.length}</span>
      </div>
      <p className={v2.helper}>
        Decisions or updates other departments — or the whole base — need to hear from this meeting.
      </p>

      {schemaPending ? (
        <div className={v2.softNotice} role="status">
          Cascading messages aren&apos;t turned on yet in this environment. You can still finish and send your meeting recap as usual.
        </div>
      ) : (
        <>
          {error ? <Notice>{error}</Notice> : null}

          {canEdit ? (
            <form className={v2.inlineForm} onSubmit={(e) => void addMessage(e)}>
              <label className="sr-only" htmlFor="cascade-target">
                Who should receive this message
              </label>
              <select
                id="cascade-target"
                className={v2.select}
                value={targetDeptId}
                onChange={(e) => setTargetDeptId(e.target.value)}
              >
                <option value="">All departments (Base-wide)</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <label className="sr-only" htmlFor="cascade-message">
                Message to share
              </label>
              <textarea
                id="cascade-message"
                className={v2.textarea}
                placeholder="Write a clear update for another department or the whole base…"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                maxLength={L10_CASCADING_MESSAGE_MAX}
              />
              <button type="submit" className={styles.btnPrimary} disabled={saving || !draft.trim()}>
                {saving ? "Saving…" : "Add cascading message"}
              </button>
            </form>
          ) : null}

          {loading ? (
            <div className={v2.skeletonCard}>
              <div className={v2.skeletonBarShort} />
            </div>
          ) : messages.length === 0 ? (
            <Empty>No cascading messages recorded for this meeting yet.</Empty>
          ) : (
            <ul className={v2.stack}>
              {messages.map((msg) => {
                const canDelete = canManage || msg.created_by === viewerId;
                return (
                  <li key={msg.id} className={v2.panelCard}>
                    <div className={v2.cardHeader}>
                      <div className={styles.rowMain}>
                        <div className={v2.cardMeta}>
                          {msg.base_wide
                            ? "All departments (Base-wide)"
                            : `To ${msg.target_department?.name ?? "department"}`}{" "}
                          · {formatDay(Date.parse(msg.created_at), timezone)}
                        </div>
                      </div>
                      {canDelete ? (
                        <button
                          type="button"
                          className={v2.iconBtn}
                          aria-label="Delete cascading message"
                          disabled={deletingId === msg.id}
                          onClick={() => void deleteMsg(msg.id)}
                        >
                          Remove
                        </button>
                      ) : null}
                    </div>
                    <p className={v2.cascadeMessage}>{msg.message}</p>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
