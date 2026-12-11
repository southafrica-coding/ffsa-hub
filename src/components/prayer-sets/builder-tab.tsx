"use client";

/**
 * Builder: the teams, one position at a time.
 *
 * Phone (390px): ONE team-day card, picked with Blue/Red + Tue–Fri chips and
 * a date stepper. No wide grid. Every position is a full-width select of the
 * people free that day (cleared first, then those in training) plus OPEN.
 * From md the same chips pick a week and its days sit side by side.
 *
 * Thursday is Worship in the Word: worship leader, vocals and keys only.
 * Bass and violin are optional: an empty one stays blank, not OPEN.
 * Deliberately no rule checks here (Jaden's call): nothing is flagged or blocked.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils/cn";
import { call, errorText, toGrid, type ApiError } from "./api";
import { COLOURS, THURSDAY_POSITIONS, WEEKDAYS, fmtDay, isAwayOn, levelLabel, weekOf } from "./format";
import { Btn, ColourDot, Empty, Loading, Notice, Toggle } from "./ui";
import type { Colour, Grid, GridPerson, Position, Rotation, RotationDate, Slot, Weekday } from "./types";

const OPEN = "__open";

function isFree(p: GridPerson, date: RotationDate): boolean {
  const a = p.availability;
  return !!a && a.can_serve && a.available_days.includes(date.weekday) && !isAwayOn(a.away_ranges, date.set_date);
}

type Option = { id: string; label: string };

/**
 * Hub Backend sends each cell's choices (optionsBySlotId): free that day and
 * cleared for the position, with "in training" marked. If a response ever
 * lacks them, fall back to working it out from people + their answers.
 */
function optionsFor(grid: Grid, slot: Slot, date: RotationDate, positionId: string) {
  const cleared: Option[] = [];
  const training: Option[] = [];
  const byName = (a: Option, b: Option) => a.label.localeCompare(b.label);
  const given = grid.options?.[slot.id];
  if (given) {
    for (const o of given) {
      if (o.training) training.push({ id: o.person_id, label: `${o.display_name} · Training` });
      else cleared.push({ id: o.person_id, label: `${o.display_name} · ${levelLabel(o.evaluation_level, "short")}` });
    }
    return { cleared: cleared.sort(byName), training: training.sort(byName) };
  }
  for (const p of grid.people) {
    if (!isFree(p, date)) continue;
    if (p.cleared_positions.includes(positionId)) cleared.push({ id: p.id, label: `${p.display_name} · ${levelLabel(p.evaluation_level, "short")}` });
    else if (p.availability?.positions.includes(positionId)) training.push({ id: p.id, label: `${p.display_name} · Training` });
  }
  return { cleared: cleared.sort(byName), training: training.sort(byName) };
}

function SlotSelect({
  slot,
  position,
  number,
  date,
  grid,
  saving,
  failed,
  onPick,
}: {
  slot: Slot;
  position: Position;
  number: number | null;
  date: RotationDate;
  grid: Grid;
  saving: boolean;
  failed: boolean;
  onPick: (slot: Slot, value: string) => void;
}) {
  const { cleared, training } = useMemo(() => optionsFor(grid, slot, date, position.id), [grid, slot, date, position.id]);
  const value = slot.is_open ? OPEN : slot.person_id ?? "";
  const known = new Set([...cleared, ...training].map((o) => o.id));
  // Whoever is in the cell stays selectable even if they're no longer "free".
  const currentName =
    slot.person_id && !known.has(slot.person_id)
      ? slot.person_name ?? grid.people.find((p) => p.id === slot.person_id)?.display_name ?? "Someone"
      : null;
  const id = `ps-slot-${slot.id}`;
  const label = `${position.label}${number ? ` ${number}` : ""}`;
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label htmlFor={id} className="mono-label">
          {label}
        </label>
        <span className="font-mono text-[9px] font-bold uppercase tracking-[0.1em] text-[color:var(--text-quiet)]">
          {saving ? "Saving…" : failed ? <span className="text-destructive">Not saved</span> : position.is_optional ? "Optional" : ""}
        </span>
      </div>
      <select
        id={id}
        value={value}
        disabled={saving}
        onChange={(e) => onPick(slot, e.target.value)}
        className={cn("min-h-11 w-full", slot.is_open && "font-semibold")}
      >
        <option value="">{position.is_optional ? "Leave blank" : "Not filled yet"}</option>
        {currentName && <option value={slot.person_id!}>{currentName}</option>}
        {cleared.length > 0 && (
          <optgroup label="Free and cleared">
            {cleared.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </optgroup>
        )}
        {training.length > 0 && (
          <optgroup label="Free · in training">
            {training.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </optgroup>
        )}
        <option value={OPEN}>OPEN</option>
      </select>
    </div>
  );
}

function DayCard({
  date,
  grid,
  saving,
  failed,
  onPick,
}: {
  date: RotationDate;
  grid: Grid;
  saving: Set<string>;
  failed: Set<string>;
  onPick: (slot: Slot, value: string) => void;
}) {
  const thursday = date.weekday === "thu";
  const order = new Map(grid.positions.map((p, i) => [p.id, i]));
  const slots = grid.slots
    .filter((s) => s.date_id === date.id && (!thursday || THURSDAY_POSITIONS.has(s.position_id)))
    .sort((a, b) => (order.get(a.position_id) ?? 99) - (order.get(b.position_id) ?? 99) || a.slot_index - b.slot_index);
  const perPosition = new Map<string, number>();
  for (const s of slots) perPosition.set(s.position_id, (perPosition.get(s.position_id) ?? 0) + 1);
  const weekday = WEEKDAYS.find((w) => w.value === date.weekday)!;
  const filled = slots.filter((s) => s.person_id).length;

  const section = (key: "leading" | "band", title: string) => {
    const list = slots.filter((s) => s.section === key);
    if (!list.length) return null;
    return (
      <div className="space-y-3.5 px-4 py-4">
        <p className="font-mono text-[9.5px] font-bold uppercase tracking-[0.18em] text-ink">{title}</p>
        {list.map((s) => {
          const position = grid.positions.find((p) => p.id === s.position_id) ?? { id: s.position_id, label: s.position_id, is_optional: false, sort_order: 0 };
          return (
            <SlotSelect
              key={s.id}
              slot={s}
              position={position}
              number={(perPosition.get(s.position_id) ?? 0) > 1 ? s.slot_index : null}
              date={date}
              grid={grid}
              saving={saving.has(s.id)}
              failed={failed.has(s.id)}
              onPick={onPick}
            />
          );
        })}
      </div>
    );
  };

  return (
    <section className="min-w-0 border border-ink bg-white" aria-label={`${date.colour} ${weekday.label} ${fmtDay(date.set_date)}`}>
      <div className="flex items-center justify-between gap-3 bg-ink px-4 py-3 text-white">
        <span className="flex min-w-0 items-center gap-2">
          <ColourDot colour={date.colour} className="h-3 w-3" />
          <span className="truncate font-display text-[17px] font-black uppercase tracking-[0.03em]">
            {date.colour === "blue" ? "Blue" : "Red"} {weekday.label}
          </span>
        </span>
        <span className="shrink-0 font-mono text-[10px] font-bold tracking-[0.12em] text-[#C5C2AE]">{fmtDay(date.set_date).toUpperCase()}</span>
      </div>
      {thursday && (
        <p className="border-b border-surface-4 bg-bone px-4 py-2 text-[12.5px] text-ink">
          Worship in the Word: worship leader, vocals and keys only.
        </p>
      )}
      {slots.length === 0 ? (
        <p className="px-4 py-6 text-[13.5px] text-[color:var(--text-tertiary)]">No positions on this day yet.</p>
      ) : (
        <div className="divide-y divide-surface-4">
          {section("leading", "Worship leading")}
          {section("band", "Band")}
        </div>
      )}
      <p className="border-t border-surface-4 px-4 py-2.5 font-mono text-[9.5px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-tertiary)]">
        {filled} of {slots.length} filled
      </p>
    </section>
  );
}

export function BuilderTab({ rotation }: { rotation: Rotation }) {
  const [grid, setGrid] = useState<Grid | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [colour, setColour] = useState<Colour>(rotation.week1_colour);
  const [weekday, setWeekday] = useState<Weekday>("tue");
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const [saveError, setSaveError] = useState<ApiError | null>(null);
  const base = `/api/prayer-sets/rotations/${rotation.id}`;

  const load = useCallback(async () => {
    const r = await call(`${base}/grid`);
    if (r.ok) {
      const g = toGrid(r.data);
      setGrid({ ...g, dates: g.dates.length ? g.dates : rotation.dates });
      setError(null);
    } else {
      setError(r.error);
    }
  }, [base, rotation.dates]);

  useEffect(() => {
    void load();
  }, [load]);

  const matches = useMemo(
    () => (grid?.dates ?? []).filter((d) => d.colour === colour && d.weekday === weekday),
    [grid, colour, weekday]
  );
  const at = Math.min(step, Math.max(0, matches.length - 1));
  const current = matches[at] ?? null;
  const week = current ? (grid?.dates ?? []).filter((d) => weekOf(d.set_date) === weekOf(current.set_date)) : [];

  async function pick(slot: Slot, value: string) {
    if (!grid) return;
    const patch = value === OPEN ? { person_id: null, is_open: true } : { person_id: value || null, is_open: false };
    const name = patch.person_id
      ? grid.options?.[slot.id]?.find((o) => o.person_id === patch.person_id)?.display_name ??
        grid.people.find((p) => p.id === patch.person_id)?.display_name ??
        slot.person_name
      : null;
    const before = grid.slots;
    setGrid({ ...grid, slots: grid.slots.map((s) => (s.id === slot.id ? { ...s, ...patch, person_name: name } : s)) });
    setSaving((x) => new Set(x).add(slot.id));
    setFailed((x) => {
      const n = new Set(x);
      n.delete(slot.id);
      return n;
    });
    const r = await call(`${base}/slots/${slot.id}`, { method: "PATCH", body: patch });
    setSaving((x) => {
      const n = new Set(x);
      n.delete(slot.id);
      return n;
    });
    if (!r.ok) {
      setGrid((g) => (g ? { ...g, slots: before } : g));
      setFailed((x) => new Set(x).add(slot.id));
      setSaveError(r.error);
    } else setSaveError(null);
  }

  if (error && !grid) return <Notice tone="error">{errorText(error, "the builder")}</Notice>;
  if (!grid) return <Loading what="Loading the teams" />;

  const cardProps = { grid, saving, failed, onPick: pick };

  return (
    <div className="space-y-4">
      <div className="space-y-2.5">
        <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Team colour">
          {COLOURS.map((c) => (
            <Toggle
              key={c.value}
              on={colour === c.value}
              onClick={() => {
                setColour(c.value);
                setStep(0);
              }}
            >
              <ColourDot colour={c.value} /> {c.label}
            </Toggle>
          ))}
        </div>
        <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Day">
          {WEEKDAYS.map((w) => (
            <Toggle
              key={w.value}
              on={weekday === w.value}
              label={w.label}
              onClick={() => {
                setWeekday(w.value);
                setStep(0);
              }}
            >
              {w.short}
            </Toggle>
          ))}
        </div>
        <div className="grid grid-cols-[44px_minmax(0,1fr)_44px] items-center border border-rule-strong">
          <button
            type="button"
            aria-label="Previous date"
            disabled={at <= 0}
            onClick={() => setStep(at - 1)}
            className="flex h-11 w-11 items-center justify-center text-[18px] text-ink disabled:text-[color:var(--text-quiet)]"
          >
            ‹
          </button>
          <p className="min-w-0 truncate text-center text-[13.5px] font-semibold text-ink" aria-live="polite">
            {current ? `${fmtDay(current.set_date)} · ${at + 1} of ${matches.length}` : "No dates"}
          </p>
          <button
            type="button"
            aria-label="Next date"
            disabled={at >= matches.length - 1}
            onClick={() => setStep(at + 1)}
            className="flex h-11 w-11 items-center justify-center text-[18px] text-ink disabled:text-[color:var(--text-quiet)]"
          >
            ›
          </button>
        </div>
      </div>

      {saveError && <Notice tone="error">{errorText(saveError, "that change")} The position was put back.</Notice>}

      {!current ? (
        <Empty title={`No ${colour} ${WEEKDAYS.find((w) => w.value === weekday)!.label}s`}>
          This rotation has no set on that team-day. Pick another colour or day.
        </Empty>
      ) : (
        <>
          <div className="md:hidden">
            <DayCard date={current} {...cardProps} />
          </div>
          <div className="hidden gap-4 md:grid md:grid-cols-2 xl:grid-cols-4">
            {week.map((d) => (
              <DayCard key={d.id} date={d} {...cardProps} />
            ))}
          </div>
        </>
      )}

      <div className="flex justify-end">
        <Btn tone="quiet" onClick={() => void load()}>
          Refresh
        </Btn>
      </div>
    </div>
  );
}
