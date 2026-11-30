"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";

import type { OkrStatus } from "@/types/okrs";
import s from "./dept-okrs.module.css";
import { postDepartmentUpdate } from "./dept-api";
import {
  STATUS_TEXT,
  ago,
  carriedValue,
  failureMessage,
  minutesLeft,
  shortName,
  summariseRun,
  type BoardKr,
  type QueueGroup,
  type RunResult,
  type SaveFailure,
} from "./dept-model";
import { StatusIcon } from "./status-icon";
import { useKrHistory } from "./use-kr-history";

/** Choice order from the mockup: the likely answers first. */
const CHOICES: OkrStatus[] = ["moving_forward", "in_progress", "stuck", "complete", "not_started"];

const WHY: Record<OkrStatus, string> = {
  complete: "Done. Nothing left to do this cycle",
  moving_forward: "Real progress since the last check-in",
  in_progress: "Work is happening, nothing to show yet",
  stuck: "Blocked. Say what would unblock it",
  not_started: "Hasn’t begun yet",
};

const GROUP_LABEL: Record<QueueGroup, string> = {
  stuck: "Stuck",
  never: "Never updated",
  stale: "Not updated in the last month",
  recent: "Updated this month",
};

/**
 * Direction B: the monthly department check-in. One key result per screen,
 * stuck first, then never updated, then oldest. Each "Post and next" is one
 * ordinary check-in on the existing endpoint; Skip posts nothing.
 */
export function DeptCheckin({
  queue,
  deptName,
  now,
  onPosted,
  onFinish,
}: {
  queue: { item: BoardKr; group: QueueGroup }[];
  deptName: string;
  now: Date;
  onPosted: (krId: string, status: OkrStatus, value: number | null, at: string) => void;
  onFinish: (results: RunResult[]) => void;
}) {
  const [idx, setIdx] = useState(0);
  const [results, setResults] = useState<RunResult[]>([]);
  const [visited, setVisited] = useState<Set<string>>(new Set());
  const cur = queue[idx]?.item ?? null;
  const [status, setStatus] = useState<OkrStatus>(cur?.kr.current_status ?? "not_started");
  const [note, setNote] = useState("");
  const [posting, setPosting] = useState(false);
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const headingId = useId();
  const noteId = useId();
  const { state: history } = useKrHistory(cur?.kr.id ?? null);

  const postedById = useMemo(() => new Map(results.map((r) => [r.krId, r])), [results]);

  // A new step: fresh form, focus on the card so a screen reader hears the key result.
  useEffect(() => {
    if (!cur) return;
    const prior = postedById.get(cur.kr.id);
    setStatus(prior?.to ?? cur.kr.current_status);
    setNote("");
    setFailure(null);
    cardRef.current?.focus({ preventScroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx]);

  // 1–5 picks a choice on a keyboard, unless the person is typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const n = Number(e.key);
      if (n >= 1 && n <= CHOICES.length) setStatus(CHOICES[n - 1]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function finish(list = results) {
    onFinish(list);
  }

  function advance(list = results) {
    if (cur) setVisited((v) => new Set(v).add(cur.kr.id));
    if (idx + 1 >= queue.length) finish(list);
    else setIdx(idx + 1);
  }

  async function postAndNext() {
    if (!cur || posting) return;
    setPosting(true);
    setFailure(null);
    // No number field here, so the tracked figure is carried, never wiped.
    const value = carriedValue(null, cur.kr.current_value);
    const r = await postDepartmentUpdate(cur.kr.id, { status, value, comment: note.trim() || null });
    setPosting(false);
    if (!r.ok) {
      setFailure(r.kind);
      return;
    }
    onPosted(cur.kr.id, status, value, r.at);
    const from = postedById.get(cur.kr.id)?.from ?? cur.kr.current_status;
    const next = [
      ...results.filter((x) => x.krId !== cur.kr.id),
      { krId: cur.kr.id, code: cur.code, text: cur.kr.description, from, to: status },
    ];
    setResults(next);
    advance(next);
  }

  if (!cur) return null;

  const remaining = queue.length - idx;
  const last = history.status === "ready" ? history.entries.find((e) => e.kind === "checkin") : undefined;
  const groups = (["stuck", "never", "stale", "recent"] as QueueGroup[])
    .map((g) => ({ g, items: queue.map((q, i) => ({ ...q, i })).filter((q) => q.group === g) }))
    .filter((x) => x.items.length > 0);

  return (
    <div>
      <div className={`${s.flowTop} ${s.rise}`} style={{ ["--i" as string]: 0 }}>
        <button type="button" className={s.link} onClick={() => finish()}>
          ✕&nbsp; Close
        </button>
        <span className={`${s.mono} ${s.num}`} aria-live="polite">
          {idx + 1} of {queue.length} · ~{minutesLeft(remaining)} min left
        </span>
      </div>
      <div className={s.flowTitle}>
        <span className={s.dsw} aria-hidden />
        <span>
          <b>{deptName} department check-in</b>
          <small>Do it together in your team meeting, or on your own for the team</small>
        </span>
      </div>
      <div
        className={s.prog}
        role="progressbar"
        aria-label="Check-in progress"
        aria-valuemin={0}
        aria-valuemax={queue.length}
        aria-valuenow={idx}
      >
        <i style={{ width: `${Math.max(2, (idx / queue.length) * 100)}%` }} />
      </div>

      <div className={s.flow}>
        <nav className={s.queue} aria-label="Key results in this check-in">
          <div className={s.qH}>
            <span>
              <span className={s.dsw} aria-hidden /> {deptName} check-in
            </span>
            <span className={s.mono}>
              {idx + 1} of {queue.length}
            </span>
          </div>
          {groups.map(({ g, items }) => (
            <div key={g}>
              <div className={s.qG}>{GROUP_LABEL[g]}</div>
              {items.map((q) => {
                const done = postedById.get(q.item.kr.id);
                return (
                  <button
                    key={q.item.kr.id}
                    type="button"
                    className={`${s.qI} ${done || visited.has(q.item.kr.id) ? s.qDone : ""}`}
                    aria-current={q.i === idx ? "step" : undefined}
                    onClick={() => setIdx(q.i)}
                  >
                    <span>
                      <StatusIcon status={done?.to ?? q.item.kr.current_status} />
                    </span>
                    <span className={s.qTx}>
                      {q.item.code} {q.item.kr.description}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className={s.flowMain}>
          <section
            ref={cardRef}
            key={cur.kr.id}
            className={`${s.fcard} ${s.rise}`}
            style={{ ["--i" as string]: 1 }}
            tabIndex={-1}
            aria-labelledby={headingId}
          >
            <div className={s.eyebrow}>
              {cur.objectiveShort} · KR {cur.code}
            </div>
            <p id={headingId} className={s.krBig}>
              {cur.kr.description}
            </p>

            <div className={s.last}>
              {history.status === "loading" && <span>Loading the last update…</span>}
              {history.status === "error" && <span>The last update didn&rsquo;t load. You can still post.</span>}
              {history.status === "ready" && !last && (
                <span>
                  No {deptName} update yet. This will be the first.
                </span>
              )}
              {history.status === "ready" && last && last.kind === "checkin" && (
                <>
                  Last {deptName} update: <b>{STATUS_TEXT[last.checkin.status]}</b>, {ago(last.at, now)}
                  {last.checkin.comment && (
                    <>
                      <br />
                      &ldquo;{last.checkin.comment}&rdquo;
                    </>
                  )}
                  {shortName(last.author) && <div className={s.audit}>Posted by {shortName(last.author)}</div>}
                </>
              )}
            </div>

            <fieldset className={s.sec} style={{ border: 0, padding: 0, margin: "22px 0 0", minWidth: 0 }}>
              <legend className={s.secT}>Where is {deptName} on this now?</legend>
              <div className={s.choices} role="radiogroup" aria-label="Status">
                {CHOICES.map((st, i) => (
                  <button
                    key={st}
                    type="button"
                    role="radio"
                    aria-checked={status === st}
                    className={s.choice}
                    onClick={() => setStatus(st)}
                  >
                    <span>
                      <StatusIcon status={st} size={20} />
                    </span>
                    <span>
                      <span className={s.lbl}>{STATUS_TEXT[st]}</span>
                      <span className={s.why}>{WHY[st]}</span>
                    </span>
                    <span className={s.key} aria-hidden>
                      {i + 1}
                    </span>
                  </button>
                ))}
              </div>
            </fieldset>

            <div className={s.sec}>
              <div className={s.secT}>
                <label htmlFor={noteId}>One line for the team update</label>
                <span>Optional</span>
              </div>
              <textarea
                id={noteId}
                className={s.note}
                style={{ minHeight: 72 }}
                value={note}
                maxLength={2000}
                placeholder="What changed, or what would unblock it"
                onChange={(e) => setNote(e.target.value)}
              />
            </div>

            {failure && (
              <p className={s.alert} role="alert">
                {failureMessage(failure)}
              </p>
            )}

            <div className={s.flowActions}>
              <button type="button" className={`${s.btn} ${s.btnGhost}`} onClick={() => advance()} disabled={posting}>
                Skip
              </button>
              <button type="button" className={`${s.btn} ${s.btnYellow}`} onClick={postAndNext} disabled={posting}>
                {posting ? "Posting…" : idx + 1 >= queue.length ? "Post and finish" : "Post and next →"}
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

/** The finish screen: what the department just did, in plain numbers. */
export function CheckinDone({
  results,
  deptName,
  onBack,
}: {
  results: RunResult[];
  deptName: string;
  onBack: () => void;
}) {
  const sum = summariseRun(results);
  const heroRef = useRef<HTMLDivElement>(null);
  useEffect(() => heroRef.current?.focus(), []);

  return (
    <div className={s.doneWrap}>
      <div ref={heroRef} className={`${s.doneHero} ${s.rise}`} tabIndex={-1} role="status">
        <div className={s.doneMark} aria-hidden>
          <svg width="30" height="30" viewBox="0 0 30 30">
            <path d="M7 15.5l5 5L23 9.5" stroke="#0A0A0A" strokeWidth="3.2" fill="none" />
          </svg>
        </div>
        <h2 className={s.doneTitle}>{sum.reviewed > 0 ? `${deptName} check-in done` : "Nothing posted"}</h2>
        <p>
          {sum.reviewed > 0
            ? `${sum.reviewed} key result${sum.reviewed === 1 ? "" : "s"} reviewed and posted as ${deptName} department updates. The OKR wall now shows where ${deptName} stands today.`
            : `You skipped every key result, so ${deptName}'s OKRs are as they were. Start again from the board any time.`}
        </p>
      </div>

      {sum.reviewed > 0 && (
        <>
          <div className={`${s.stats} ${s.rise}`} style={{ ["--i" as string]: 1 }}>
            <div className={s.stat}>
              <div className={`${s.statV} ${s.num}`}>{sum.reviewed}</div>
              <div className={s.statL}>Reviewed</div>
            </div>
            <div className={s.stat}>
              <div className={`${s.statV} ${s.num}`} style={{ color: "var(--o-green)" }}>
                {sum.movedUp}
              </div>
              <div className={s.statL}>Moved up</div>
            </div>
            <div className={s.stat}>
              <div className={`${s.statV} ${s.num}`} style={{ color: sum.stillStuck ? "var(--o-red)" : undefined }}>
                {sum.stillStuck}
              </div>
              <div className={s.statL}>Still stuck</div>
            </div>
          </div>

          {sum.moves.length > 0 && (
            <div className={s.rise} style={{ ["--i" as string]: 2, marginTop: 20 }}>
              <div className={s.secT}>What moved</div>
              <ul className={s.moves} style={{ marginTop: 0 }}>
                {sum.moves.map((m) => (
                  <li key={m.krId} className={s.move}>
                    <span className={s.moveT}>
                      <span className={s.krCode}>{m.code}</span>
                      {m.text}
                    </span>
                    <span className={s.arrow}>
                      <StatusIcon status={m.from} />
                      <span aria-hidden>→</span>
                      <StatusIcon status={m.to} />
                      <span className={s.srOnly}>
                        {STATUS_TEXT[m.from]} to {STATUS_TEXT[m.to]}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}

      <div className={`${s.doneActions} ${s.rise}`} style={{ ["--i" as string]: 3 }}>
        <button type="button" className={`${s.btn} ${s.btnInk}`} onClick={onBack}>
          Back to {deptName}
        </button>
      </div>
    </div>
  );
}
