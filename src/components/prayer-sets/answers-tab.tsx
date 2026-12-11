"use client";

/**
 * Answers: who has answered the availability form and what they said.
 * Cards on a phone, a table from md. Managers can enter an answer that came
 * in on Slack or by hand, or override one (Jaden's corrections), send the
 * reminder now, and download everything as CSV.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { call, errorText, listOf, toAnswerRow, type ApiError } from "./api";
import { fmtDay, fmtWhen, levelLabel, plural, positionLabel, WEEKDAYS } from "./format";
import { Btn, BtnLink, Empty, LevelBadge, Loading, Notice, Panel, Tag, Toggle } from "./ui";
import { AnswerEditor } from "./answer-editor";
import type { AnswerRow, Availability, Rotation } from "./types";

const SOURCE_LABEL: Record<Availability["source"], string> = {
  hub: "Hub form",
  slack: "Slack",
  manual: "Entered",
  jaden_override: "Jaden override",
};

type Filter = "all" | "answered" | "waiting";

// Opening the form seeds an empty row per person, so "answered" means submitted.
const answered = (r: AnswerRow) => !!r.availability?.submitted_at;

function days(a: Availability) {
  return a.available_days.length ? WEEKDAYS.filter((w) => a.available_days.includes(w.value)).map((w) => w.short).join(" · ") : "—";
}

function positions(a: Availability) {
  return a.positions.length ? a.positions.map((p) => positionLabel(p)).join(", ") : "—";
}

function away(a: Availability) {
  if (!a.away_ranges.length) return null;
  const list = a.away_ranges.map((r) => (r.start === r.end ? fmtDay(r.start) : `${fmtDay(r.start)} – ${fmtDay(r.end)}`)).join("; ");
  return a.away_note ? `${list} (${a.away_note})` : list;
}

export function AnswersTab({ rotation }: { rotation: Rotation }) {
  const [rows, setRows] = useState<AnswerRow[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [editing, setEditing] = useState<AnswerRow | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [reminding, setReminding] = useState(false);
  const [flash, setFlash] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const base = `/api/prayer-sets/rotations/${rotation.id}`;

  const load = useCallback(async () => {
    const r = await call(`${base}/availability`);
    if (r.ok) {
      setRows(
        listOf(r.data, "rows", "availability", "people")
          .map(toAnswerRow)
          .filter((x): x is AnswerRow => !!x)
          .sort((a, b) => a.display_name.localeCompare(b.display_name))
      );
      setError(null);
    } else {
      setError(r.error);
      setRows((x) => x ?? []);
    }
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  const done = (rows ?? []).filter(answered).length;
  const waiting = (rows?.length ?? 0) - done;
  const shown = useMemo(
    () => (rows ?? []).filter((r) => filter === "all" || (filter === "answered" ? answered(r) : !answered(r))),
    [rows, filter]
  );

  async function remind() {
    setReminding(true);
    const r = await call<{ sent?: number; enabled?: boolean; failed?: number; rotations?: { skipped?: string }[] }>(
      `${base}/remind`,
      { method: "POST", body: {} }
    );
    setReminding(false);
    setConfirming(false);
    if (!r.ok) return setFlash({ tone: "error", text: errorText(r.error, "the reminders") });
    const sent = typeof r.data?.sent === "number" ? r.data.sent : null;
    if (r.data?.enabled === false)
      return setFlash({ tone: "error", text: "Reminders aren't switched on for the Hub yet, so nothing was sent." });
    if (r.data?.rotations?.[0]?.skipped && !sent)
      return setFlash({ tone: "error", text: "Nothing was sent for this rotation. Check the form is open and required." });
    setFlash({
      tone: "ok",
      text:
        sent === null
          ? "Reminders sent."
          : sent === 0
            ? "No one needed a reminder today."
            : `Reminder sent to ${plural(sent, "person", "people")}.`,
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 border border-ink">
        <div className="border-r border-ink px-4 py-3">
          <div className="mono-label mb-1.5">Answered</div>
          <div className="numeral text-[34px]">{rows ? done : "–"}</div>
        </div>
        <div className="px-4 py-3">
          <div className="mono-label mb-1.5">Waiting on</div>
          <div className="numeral text-[34px]">{rows ? waiting : "–"}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5 md:flex md:justify-end">
        <BtnLink href={`${base}/availability?format=csv`} download={`${rotation.name} answers.csv`}>
          Download CSV
        </BtnLink>
        <Btn tone="outline" onClick={() => setConfirming(true)} disabled={reminding || waiting === 0 || rows === null}>
          Send reminders
        </Btn>
      </div>

      {confirming && (
        <div className="border border-ink bg-bone px-4 py-3.5">
          <p className="text-[14px] text-ink">
            Send a reminder now to the {plural(waiting, "person", "people")} who haven&rsquo;t answered?
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2.5 md:flex">
            <Btn tone="quiet" onClick={() => setConfirming(false)}>
              Not now
            </Btn>
            <Btn onClick={remind} disabled={reminding}>
              {reminding ? "Sending…" : "Send"}
            </Btn>
          </div>
        </div>
      )}
      {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
      {error && <Notice tone="error">{errorText(error, "the answers")}</Notice>}

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
        {(["all", "answered", "waiting"] as Filter[]).map((f) => (
          <Toggle key={f} on={filter === f} onClick={() => setFilter(f)}>
            {f === "all" ? `All ${rows?.length ?? ""}` : f === "answered" ? `Answered ${done}` : `Waiting ${waiting}`}
          </Toggle>
        ))}
      </div>

      {rows === null ? (
        <Loading what="Loading answers" />
      ) : shown.length === 0 ? (
        <Empty title={rows.length === 0 ? "No one to ask yet" : "Nothing here"}>
          {rows.length === 0 ? "Add people to the eligible list first." : "Try another filter."}
        </Empty>
      ) : (
        <>
          {/* Phone: one card per person. */}
          <ul className="space-y-2.5 md:hidden">
            {shown.map((r) => {
              const a = r.availability;
              return (
                <li key={r.person_id} className="border border-ink bg-white">
                  <div className="flex items-start justify-between gap-3 px-4 pt-3.5">
                    <div className="min-w-0">
                      <p className="truncate text-[15px] font-semibold text-ink">{r.display_name}</p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        <LevelBadge level={r.evaluation_level} />
                        {!r.linked && <Tag>No account</Tag>}
                      </div>
                    </div>
                    {answered(r) && a ? (
                      a.can_serve ? <Tag tone="good">{SOURCE_LABEL[a.source]}</Tag> : <Tag tone="warn">Can&rsquo;t serve</Tag>
                    ) : (
                      <Tag>Waiting</Tag>
                    )}
                  </div>
                  {answered(r) && a && a.can_serve && (
                    <dl className="mt-3 grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-1.5 px-4 text-[13px]">
                      <dt className="mono-label pt-0.5">Days</dt>
                      <dd className="text-ink">{days(a)}</dd>
                      <dt className="mono-label pt-0.5">Positions</dt>
                      <dd className="text-ink">{positions(a)}</dd>
                      <dt className="mono-label pt-0.5">Team now</dt>
                      <dd className="text-ink">{a.current_team ?? "—"}</dd>
                      <dt className="mono-label pt-0.5">How often</dt>
                      <dd className="text-ink">{a.frequency ?? "—"}</dd>
                      <dt className="mono-label pt-0.5">Mondays</dt>
                      <dd className="text-ink">{a.occasional_mondays ? "Yes" : "No"}</dd>
                      {away(a) && (
                        <>
                          <dt className="mono-label pt-0.5">Away</dt>
                          <dd className="text-ink">{away(a)}</dd>
                        </>
                      )}
                    </dl>
                  )}
                  {a?.concerns && (
                    <p className="mx-4 mt-3 border-l-2 border-yellow pl-2.5 text-[13px] leading-[1.5] text-[color:var(--text-secondary)]">
                      {a.concerns}
                    </p>
                  )}
                  <div className="mt-3 flex items-center justify-between gap-3 border-t border-surface-4 py-1 pl-4 pr-1">
                    <span className="text-[12px] text-[color:var(--text-tertiary)]">
                      {a?.submitted_at ? `Sent ${fmtWhen(a.submitted_at)}` : "No answer yet"}
                    </span>
                    <Btn tone="quiet" className="border-0" onClick={() => setEditing(r)}>
                      {answered(r) ? "Override" : "Enter answer"}
                    </Btn>
                  </div>
                </li>
              );
            })}
          </ul>

          {/* md and up: a table. */}
          <Panel title="Answers" meta={`${done} of ${rows.length}`} className="hidden md:block">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-ink">
                    {["Name", "Level", "Answer", "Days", "Positions", "Team now", "How often", "Mon", "Away", ""].map((h) => (
                      <th key={h} className="mono-label whitespace-nowrap px-3 py-2.5 font-bold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => {
                    const a = r.availability;
                    const ok = answered(r) && a;
                    return (
                      <tr key={r.person_id} className="border-b border-surface-4 align-top">
                        <td className="px-3 py-2.5 font-semibold text-ink">{r.display_name}</td>
                        <td className="whitespace-nowrap px-3 py-2.5">{levelLabel(r.evaluation_level, "short")}</td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          {ok ? (a.can_serve ? SOURCE_LABEL[a.source] : "Can't serve") : <span className="text-[color:var(--text-quiet)]">Waiting</span>}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">{ok && a.can_serve ? days(a) : ""}</td>
                        <td className="px-3 py-2.5">{ok && a.can_serve ? positions(a) : ""}</td>
                        <td className="px-3 py-2.5">{ok ? a.current_team ?? "" : ""}</td>
                        <td className="px-3 py-2.5">{ok && a.can_serve ? a.frequency ?? "" : ""}</td>
                        <td className="px-3 py-2.5">{ok && a.can_serve ? (a.occasional_mondays ? "Yes" : "No") : ""}</td>
                        <td className="px-3 py-2.5">{ok ? away(a) ?? "" : ""}</td>
                        <td className="px-1 py-0.5 text-right">
                          <Btn tone="quiet" className="border-0" onClick={() => setEditing(r)}>
                            {answered(r) ? "Override" : "Enter"}
                          </Btn>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}

      <AnswerEditor
        rotationId={rotation.id}
        row={editing}
        onClose={() => setEditing(null)}
        onSaved={(msg) => {
          setEditing(null);
          setFlash({ tone: "ok", text: msg });
          void load();
        }}
      />
    </div>
  );
}
