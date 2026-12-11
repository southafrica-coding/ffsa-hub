"use client";

/**
 * Create a rotation, or change one's settings. The Tue–Fri dates are built
 * from the date range and week 1's colour, then each can be dropped (In-House
 * Week, public holidays) or have its colour flipped. The availability gate is
 * off unless switched on here.
 */

import { useEffect, useState } from "react";
import { Drawer } from "@/components/ffsa";
import { call, errorText, type ApiError } from "./api";
import {
  COLOURS,
  STATUS_LABEL,
  dayInputToTs,
  fmtDay,
  generateRotationDates,
  isWeekday,
  parseDay,
  tsToDayInput,
} from "./format";
import { Btn, ColourDot, DrawerFooter, Field, Group, Notice, Toggle } from "./ui";
import type { Colour, Rotation, RotationDate, RotationStatus } from "./types";

type DraftDate = Omit<RotationDate, "id"> & { id?: string; on: boolean };

type Draft = {
  name: string;
  start_date: string;
  end_date: string;
  week1_colour: Colour;
  dates: DraftDate[];
  form_opens: string;
  form_closes: string;
  reminder_days_before: number[];
  gate_enabled: boolean;
  status: RotationStatus;
};

const REMINDER_CHOICES = [7, 5, 3, 2, 1];
const WEEKDAY_OF = ["", "", "tue", "wed", "thu", "fri", ""];

function fromRotation(r: Rotation): Draft {
  return {
    name: r.name,
    start_date: r.start_date,
    end_date: r.end_date,
    week1_colour: r.week1_colour,
    dates: r.dates.map((d) => ({ ...d, on: true })),
    form_opens: tsToDayInput(r.form_opens_at),
    form_closes: tsToDayInput(r.form_closes_at),
    reminder_days_before: r.reminder_days_before,
    gate_enabled: r.gate_enabled,
    status: r.status,
  };
}

const blank: Draft = {
  name: "",
  start_date: "",
  end_date: "",
  week1_colour: "blue",
  dates: [],
  form_opens: "",
  form_closes: "",
  reminder_days_before: [3, 1],
  gate_enabled: false,
  status: "draft",
};

export function RotationEditor({
  rotation,
  onClose,
  onSaved,
}: {
  rotation: Rotation | "new" | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const isNew = rotation === "new";
  const [d, setD] = useState<Draft>(blank);
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setProblem(null);
    setD(!rotation || rotation === "new" ? blank : fromRotation(rotation));
  }, [rotation]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));

  function rebuild(next: Partial<Draft>) {
    setD((x) => {
      const merged = { ...x, ...next };
      return {
        ...merged,
        dates: generateRotationDates(merged.start_date, merged.end_date, merged.week1_colour).map((g) => ({ ...g, on: true })),
      };
    });
  }

  // A new rotation's dates follow the range as you type it. An existing one
  // only rebuilds when asked, so edits to its dates aren't thrown away.
  function onRange(next: Partial<Draft>) {
    if (isNew) rebuild(next);
    else setD((x) => ({ ...x, ...next }));
  }

  function addDate() {
    const day = parseDay(extra);
    const weekday = day ? WEEKDAY_OF[day.getUTCDay()] : "";
    if (!day || !isWeekday(weekday)) {
      setProblem("Pick a Tuesday, Wednesday, Thursday or Friday.");
      return;
    }
    if (d.dates.some((x) => x.set_date === extra)) {
      setProblem("That date is already in the rotation.");
      return;
    }
    setProblem(null);
    set(
      "dates",
      [...d.dates, { set_date: extra, weekday, colour: d.week1_colour, on: true }].sort((a, b) =>
        a.set_date.localeCompare(b.set_date)
      )
    );
    setExtra("");
  }

  async function save() {
    const kept = d.dates.filter((x) => x.on);
    if (!d.name.trim()) return setProblem("Give the rotation a name.");
    if (!d.start_date || !d.end_date || d.end_date < d.start_date) return setProblem("Check the start and end dates.");
    if (kept.length === 0) return setProblem("Keep at least one set date.");
    if (d.form_opens && d.form_closes && d.form_closes < d.form_opens) return setProblem("The form must close after it opens.");
    setProblem(null);
    setBusy(true);
    setError(null);
    const body = {
      name: d.name.trim(),
      start_date: d.start_date,
      end_date: d.end_date,
      week1_colour: d.week1_colour,
      form_opens_at: d.form_opens ? dayInputToTs(d.form_opens, "start") : null,
      form_closes_at: d.form_closes ? dayInputToTs(d.form_closes, "end") : null,
      reminder_days_before: [...d.reminder_days_before].sort((a, b) => b - a),
      gate_enabled: d.gate_enabled,
      ...(isNew ? {} : { status: d.status }),
    };
    // Hub Backend takes { date, colour }. On an existing rotation the dates
    // are only sent when they changed, because replacing them rebuilds cells.
    const dates = kept.map((x) => ({ date: x.set_date, colour: x.colour }));
    const original = isNew ? "" : JSON.stringify((rotation as Rotation).dates.map((x) => ({ date: x.set_date, colour: x.colour })));
    const payload = isNew || JSON.stringify(dates) !== original ? { ...body, dates } : body;
    const r = isNew
      ? await call("/api/prayer-sets/rotations", { method: "POST", body: payload })
      : await call(`/api/prayer-sets/rotations/${(rotation as Rotation).id}`, { method: "PATCH", body: payload });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onSaved(isNew ? `${body.name} created.` : `${body.name} saved.`);
  }

  const kept = d.dates.filter((x) => x.on).length;

  return (
    <Drawer open={!!rotation} onClose={onClose} label={isNew ? "New rotation" : "Rotation settings"}>
      <div className="space-y-5 px-5 py-5">
        <Field label="Name" htmlFor="ps-r-name">
          <input
            id="ps-r-name"
            value={d.name}
            onChange={(e) => set("name", e.target.value)}
            placeholder="Prayer Set Rotation Q1 2027"
            className="w-full"
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Starts" htmlFor="ps-r-start">
            <input
              id="ps-r-start"
              type="date"
              value={d.start_date}
              onChange={(e) => onRange({ start_date: e.target.value })}
              className="w-full min-w-0"
            />
          </Field>
          <Field label="Ends" htmlFor="ps-r-end">
            <input
              id="ps-r-end"
              type="date"
              value={d.end_date}
              onChange={(e) => onRange({ end_date: e.target.value })}
              className="w-full min-w-0"
            />
          </Field>
        </div>
        <Group legend="Week 1 colour">
          <div className="grid grid-cols-2 gap-1.5">
            {COLOURS.map((c) => (
              <Toggle key={c.value} on={d.week1_colour === c.value} onClick={() => onRange({ week1_colour: c.value })}>
                <ColourDot colour={c.value} /> {c.label}
              </Toggle>
            ))}
          </div>
        </Group>

        <Group legend={`Set dates · ${kept} kept`} hint="Tap a date to leave it out. Tap its colour to swap Blue and Red.">
          {d.dates.length === 0 ? (
            <p className="text-[13px] text-[color:var(--text-tertiary)]">Pick the start and end dates first.</p>
          ) : (
            <ul className="divide-y divide-surface-4 border border-rule-strong">
              {d.dates.map((x, i) => (
                <li key={x.set_date} className="flex items-center gap-2 pr-1.5">
                  <button
                    type="button"
                    aria-pressed={x.on}
                    onClick={() => set("dates", d.dates.map((y, j) => (j === i ? { ...y, on: !y.on } : y)))}
                    className="flex min-h-11 min-w-0 flex-1 items-center gap-3 px-3 text-left !font-sans !font-normal normal-case tracking-normal"
                  >
                    <span
                      aria-hidden
                      className={`flex h-5 w-5 shrink-0 items-center justify-center border ${x.on ? "border-ink bg-ink text-white" : "border-rule-strong"}`}
                    >
                      {x.on ? "✓" : ""}
                    </span>
                    <span className={`text-[14px] ${x.on ? "text-ink" : "text-[color:var(--text-quiet)] line-through"}`}>
                      {fmtDay(x.set_date)}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`${fmtDay(x.set_date)} is ${x.colour}. Swap colour.`}
                    onClick={() =>
                      set("dates", d.dates.map((y, j) => (j === i ? { ...y, colour: y.colour === "blue" ? "red" : "blue" } : y)))
                    }
                    className="inline-flex min-h-11 min-w-[72px] items-center justify-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-secondary)]"
                  >
                    <ColourDot colour={x.colour} />
                    {x.colour}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2.5 flex gap-2">
            <label htmlFor="ps-r-extra" className="sr-only">
              Add a date
            </label>
            <input
              id="ps-r-extra"
              type="date"
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
              className="min-w-0 flex-1"
            />
            <Btn tone="outline" onClick={addDate} disabled={!extra}>
              Add
            </Btn>
          </div>
          {!isNew && (
            <Btn tone="quiet" className="mt-2.5 w-full" onClick={() => rebuild({})}>
              Rebuild dates from the range
            </Btn>
          )}
        </Group>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Form opens" htmlFor="ps-r-opens">
            <input
              id="ps-r-opens"
              type="date"
              value={d.form_opens}
              onChange={(e) => set("form_opens", e.target.value)}
              className="w-full min-w-0"
            />
          </Field>
          <Field label="Form closes" htmlFor="ps-r-closes">
            <input
              id="ps-r-closes"
              type="date"
              value={d.form_closes}
              onChange={(e) => set("form_closes", e.target.value)}
              className="w-full min-w-0"
            />
          </Field>
        </div>

        <Group legend="Reminders" hint="Days before the form closes. Sent to anyone who hasn't answered.">
          <div className="flex flex-wrap gap-1.5">
            {REMINDER_CHOICES.map((n) => {
              const on = d.reminder_days_before.includes(n);
              return (
                <Toggle
                  key={n}
                  on={on}
                  label={`${n} day${n === 1 ? "" : "s"} before`}
                  onClick={() =>
                    set(
                      "reminder_days_before",
                      on ? d.reminder_days_before.filter((x) => x !== n) : [...d.reminder_days_before, n]
                    )
                  }
                >
                  {n}d
                </Toggle>
              );
            })}
          </div>
        </Group>

        <label className="flex cursor-pointer items-start gap-3 border border-rule-strong p-3.5">
          <input
            type="checkbox"
            role="switch"
            checked={d.gate_enabled}
            onChange={(e) => set("gate_enabled", e.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-ink"
          />
          <span className="min-w-0">
            <span className="block text-[14px] font-semibold text-ink">Require the form before using the Hub</span>
            <span className="mt-1 block text-[12.5px] leading-[1.5] text-[color:var(--text-tertiary)]">
              While the form is open, people on the list see it first when they open the Hub. Off by default.
            </span>
          </span>
        </label>

        {!isNew && (
          <Field label="Stage" htmlFor="ps-r-status" hint="Open the form to collect answers. Move to Building to close it.">
            <select
              id="ps-r-status"
              value={d.status}
              onChange={(e) => set("status", e.target.value as RotationStatus)}
              className="min-h-11 w-full"
            >
              {(Object.keys(STATUS_LABEL) as RotationStatus[]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </Field>
        )}

        {problem && <Notice tone="error">{problem}</Notice>}
        {error && <Notice tone="error">{errorText(error, "this rotation")}</Notice>}
      </div>
      <DrawerFooter>
        <Btn tone="quiet" onClick={onClose}>
          Cancel
        </Btn>
        <Btn onClick={save} disabled={busy}>
          {busy ? "Saving…" : isNew ? "Create rotation" : "Save"}
        </Btn>
      </DrawerFooter>
    </Drawer>
  );
}
