"use client";

/**
 * Jaden's availability questions, one column, phone first. Shared by the
 * member form and the manager's "enter an answer" drawer so both ask exactly
 * the same thing.
 */

import { DEFAULT_POSITIONS, FREQUENCY_OPTIONS, TEAM_OPTIONS, WEEKDAYS } from "./format";
import { Btn, Field, Toggle } from "./ui";
import type { Availability, AwayRange, Weekday } from "./types";

export type AnswerDraft = {
  can_serve: boolean | null;
  current_team: string;
  available_days: Weekday[];
  positions: string[];
  away_ranges: AwayRange[];
  away_note: string;
  frequency: string;
  occasional_mondays: boolean | null;
  commitment_accepted: boolean;
  concerns: string;
};

export const EMPTY_ANSWER: AnswerDraft = {
  can_serve: null,
  current_team: "",
  available_days: [],
  positions: [],
  away_ranges: [],
  away_note: "",
  frequency: "",
  occasional_mondays: null,
  commitment_accepted: false,
  concerns: "",
};

export function draftFrom(a: Availability | null, fallbackTeam?: string | null): AnswerDraft {
  if (!a) return { ...EMPTY_ANSWER, current_team: fallbackTeam ?? "" };
  return {
    can_serve: a.can_serve,
    current_team: a.current_team ?? fallbackTeam ?? "",
    available_days: a.available_days,
    positions: a.positions,
    away_ranges: a.away_ranges,
    away_note: a.away_note ?? "",
    frequency: a.frequency ?? "",
    occasional_mondays: a.occasional_mondays,
    commitment_accepted: a.commitment_accepted,
    concerns: a.concerns ?? "",
  };
}

/** The body for PUT .../availability/me and .../availability/[personId]. */
export function answerBody(d: AnswerDraft) {
  const serving = d.can_serve !== false;
  return {
    can_serve: serving,
    current_team: d.current_team || null,
    available_days: serving ? d.available_days : [],
    positions: serving ? d.positions : [],
    // Hub Backend reads inclusive {from, to} and stores a daterange.
    away_ranges: serving ? d.away_ranges.filter((r) => r.start && r.end).map((r) => ({ from: r.start, to: r.end })) : [],
    away_note: (serving && d.away_note.trim()) || null,
    frequency: (serving && d.frequency) || null,
    occasional_mondays: serving && d.occasional_mondays === true,
    commitment_accepted: d.commitment_accepted,
    concerns: d.concerns.trim() || null,
  };
}

export type AnswerProblems = Partial<Record<"can_serve" | "days" | "positions" | "frequency" | "commitment" | "away", string>>;

export function checkAnswer(d: AnswerDraft): AnswerProblems {
  const p: AnswerProblems = {};
  if (d.can_serve === null) p.can_serve = "Choose yes or no.";
  if (d.can_serve) {
    if (d.available_days.length === 0) p.days = "Pick at least one day.";
    if (d.positions.length === 0) p.positions = "Pick at least one position.";
    if (!d.frequency) p.frequency = "Choose how often.";
    if (!d.commitment_accepted) p.commitment = "Tick the commitment to send your answer.";
  }
  if (d.away_ranges.some((r) => !r.start || !r.end || r.end < r.start)) p.away = "Each away range needs a start and an end on or after it.";
  return p;
}

const COMMITMENT = [
  "Serve on a consistent team",
  "Prepare musically before the set",
  "Find my own replacement and tell my worship leader",
  "Be on time for sound check (06:45 instruments, 06:55 vocals)",
  "Pray for the team and the set",
  "Stay for the debrief (09:30 to 09:45) and receive feedback",
  "No gossip",
  "Follow OKRs with my worship leader",
];

function Err({ msg }: { msg?: string }) {
  return msg ? <p className="mt-1.5 text-[12.5px] text-destructive">{msg}</p> : null;
}

/** One question: a numbered legend (or label, for a single control) above its answer. */
function Q({
  n,
  text,
  htmlFor,
  children,
}: {
  n: number;
  text: React.ReactNode;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  const head = (
    <>
      <span className="mr-1.5 text-[color:var(--text-quiet)]">{n}.</span>
      {text}
    </>
  );
  const cls = "mb-2.5 block text-[15px] font-semibold leading-[1.4] text-ink";
  if (htmlFor)
    return (
      <div className="min-w-0">
        <label htmlFor={htmlFor} className={cls}>
          {head}
        </label>
        {children}
      </div>
    );
  return (
    <fieldset className="min-w-0">
      <legend className={cls}>{head}</legend>
      {children}
    </fieldset>
  );
}

export function AnswerFields({
  value: d,
  onChange,
  problems = {},
  idPrefix = "ps-a",
}: {
  value: AnswerDraft;
  onChange: (next: AnswerDraft) => void;
  problems?: AnswerProblems;
  idPrefix?: string;
}) {
  const set = <K extends keyof AnswerDraft>(k: K, v: AnswerDraft[K]) => onChange({ ...d, [k]: v });
  const toggle = <T extends string>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const teams = d.current_team && !TEAM_OPTIONS.includes(d.current_team) ? [d.current_team, ...TEAM_OPTIONS] : TEAM_OPTIONS;
  const serving = d.can_serve !== false;
  let n = 0;

  return (
    <div className="space-y-6">
      <Q n={++n} text={<>Are you able to be on prayer set for this rotation?</>}>
        <div className="grid grid-cols-2 gap-1.5">
          <Toggle on={d.can_serve === true} onClick={() => set("can_serve", true)}>
            Yes
          </Toggle>
          <Toggle on={d.can_serve === false} onClick={() => set("can_serve", false)}>
            No
          </Toggle>
        </div>
        <Err msg={problems.can_serve} />
      </Q>

      <Q n={++n} htmlFor={`${idPrefix}-team`} text={<>What team are you on now?</>}>
        <select
          id={`${idPrefix}-team`}
          value={d.current_team}
          onChange={(e) => set("current_team", e.target.value)}
          className="min-h-11 w-full"
        >
          <option value="">Choose a team</option>
          {teams.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </Q>

      {serving && (
        <>
          <Q n={++n} text={<>Which days are you available?</>}>
            <div className="grid grid-cols-4 gap-1.5">
              {WEEKDAYS.map((w) => (
                <Toggle
                  key={w.value}
                  on={d.available_days.includes(w.value)}
                  label={w.label}
                  onClick={() => set("available_days", toggle(d.available_days, w.value))}
                >
                  {w.short}
                </Toggle>
              ))}
            </div>
            <p className="mt-1.5 text-[12.5px] text-[color:var(--text-tertiary)]">Thursday is Worship in the Word.</p>
            <Err msg={problems.days} />
          </Q>

          <Q n={++n} text={<>What position do you fill on a prayer set?</>}>
            <div className="grid grid-cols-2 gap-1.5">
              {DEFAULT_POSITIONS.map((p) => (
                <Toggle
                  key={p.id}
                  on={d.positions.includes(p.id)}
                  className="justify-start"
                  onClick={() => set("positions", toggle(d.positions, p.id))}
                >
                  {p.label}
                </Toggle>
              ))}
            </div>
            <Err msg={problems.positions} />
          </Q>

          <Q n={++n} text={<>Any dates you&rsquo;ll be away?</>}>
            <p className="mb-2.5 text-[12.5px] text-[color:var(--text-tertiary)]">For planning only. You don&rsquo;t need to add them to Planning Center yet.</p>
            <ul className="space-y-2">
              {d.away_ranges.map((r, i) => (
                <li key={i} className="border border-rule-strong p-3">
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="From" htmlFor={`${idPrefix}-away-${i}-a`}>
                      <input
                        id={`${idPrefix}-away-${i}-a`}
                        type="date"
                        value={r.start}
                        onChange={(e) =>
                          set("away_ranges", d.away_ranges.map((x, j) => (j === i ? { ...x, start: e.target.value, end: x.end || e.target.value } : x)))
                        }
                        className="w-full min-w-0"
                      />
                    </Field>
                    <Field label="To" htmlFor={`${idPrefix}-away-${i}-b`}>
                      <input
                        id={`${idPrefix}-away-${i}-b`}
                        type="date"
                        value={r.end}
                        min={r.start || undefined}
                        onChange={(e) => set("away_ranges", d.away_ranges.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))}
                        className="w-full min-w-0"
                      />
                    </Field>
                  </div>
                  <Btn tone="quiet" className="mt-2 w-full" onClick={() => set("away_ranges", d.away_ranges.filter((_, j) => j !== i))}>
                    Remove these dates
                  </Btn>
                </li>
              ))}
            </ul>
            <Btn tone="outline" block className="mt-2" onClick={() => set("away_ranges", [...d.away_ranges, { start: "", end: "" }])}>
              + Add dates away
            </Btn>
            <Err msg={problems.away} />
            {d.away_ranges.length > 0 && (
              <div className="mt-3">
                <label htmlFor={`${idPrefix}-away-note`} className="mono-label mb-2 block">
                  Note (optional)
                </label>
                <input
                  id={`${idPrefix}-away-note`}
                  value={d.away_note}
                  onChange={(e) => set("away_note", e.target.value)}
                  placeholder="e.g. Ministry trip"
                  className="w-full"
                />
              </div>
            )}
          </Q>

          <Q n={++n} text={<>How often are you available?</>}>
            <div className="grid grid-cols-1 gap-1.5">
              {FREQUENCY_OPTIONS.map((f) => (
                <Toggle key={f} on={d.frequency === f} className="justify-start" onClick={() => set("frequency", f)}>
                  {f}
                </Toggle>
              ))}
            </div>
            <Err msg={problems.frequency} />
          </Q>

          <Q n={++n} text={<>Are you available for occasional Mondays?</>}>
            <div className="grid grid-cols-2 gap-1.5">
              <Toggle on={d.occasional_mondays === true} onClick={() => set("occasional_mondays", true)}>
                Yes
              </Toggle>
              <Toggle on={d.occasional_mondays === false} onClick={() => set("occasional_mondays", false)}>
                No
              </Toggle>
            </div>
            <p className="mt-1.5 text-[12.5px] text-[color:var(--text-tertiary)]">Monday staff-meeting sets: arrive 07:15.</p>
          </Q>

          <Q n={++n} text={<>Commitment</>}>
            <div className="border border-ink bg-bone px-4 py-3.5">
              <p className="text-[13.5px] font-semibold text-ink">If I&rsquo;m on a prayer set, I will:</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-[13.5px] leading-[1.5] text-[color:var(--text-secondary)]">
                {COMMITMENT.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
              <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  checked={d.commitment_accepted}
                  onChange={(e) => set("commitment_accepted", e.target.checked)}
                  className="h-5 w-5 shrink-0 accent-ink"
                />
                <span className="text-[14px] font-semibold text-ink">I commit to this</span>
              </label>
            </div>
            <Err msg={problems.commitment} />
          </Q>
        </>
      )}

      <Q n={++n} htmlFor={`${idPrefix}-concerns`} text={<>Any other schedule concerns?</>}>
        <textarea
          id={`${idPrefix}-concerns`}
          rows={3}
          value={d.concerns}
          onChange={(e) => set("concerns", e.target.value)}
          placeholder="Optional"
          className="w-full"
        />
      </Q>
    </div>
  );
}
