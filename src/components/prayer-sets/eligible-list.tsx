"use client";

/**
 * The one list of everyone eligible for prayer sets, with or without a Hub
 * account. Shows evaluation level, cleared positions, current team and the
 * manager-only carry-over notes. Add / edit one person, or import levels from
 * the MASTER evaluation sheet as CSV.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { call, errorText, listOf, toPerson, type ApiError } from "./api";
import { EVALUATION_LEVELS, plural, positionLabel } from "./format";
import { Btn, Empty, LevelBadge, Loading, Notice, Panel, Tag, Toggle } from "./ui";
import { PersonEditor } from "./person-editor";
import { CsvImport } from "./csv-import";
import type { EvaluationLevel, Person } from "./types";

export function EligibleList() {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [q, setQ] = useState("");
  const [level, setLevel] = useState<EvaluationLevel | "all">("all");
  const [editing, setEditing] = useState<Person | "new" | null>(null);
  const [importing, setImporting] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await call("/api/prayer-sets/people");
    if (r.ok) {
      setPeople(listOf(r.data, "people").map(toPerson).filter((p): p is Person => !!p));
      setError(null);
    } else {
      setError(r.error);
      setPeople((p) => p ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (people ?? [])
      .filter((p) => level === "all" || p.evaluation_level === level)
      .filter((p) => !needle || p.display_name.toLowerCase().includes(needle) || (p.email ?? "").includes(needle))
      .sort((a, b) => Number(b.eligible) - Number(a.eligible) || a.display_name.localeCompare(b.display_name));
  }, [people, q, level]);

  const linked = (people ?? []).filter((p) => p.user_id).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <p className="max-w-[560px] text-[14px] leading-[1.55] text-[color:var(--text-secondary)]">
          Everyone who can be scheduled for prayer sets. People don&rsquo;t need a Hub account to be on this list.
        </p>
        <div className="grid grid-cols-2 gap-2.5 md:flex">
          <Btn tone="outline" onClick={() => setImporting(true)}>
            Import CSV
          </Btn>
          <Btn onClick={() => setEditing("new")}>Add person</Btn>
        </div>
      </div>

      {flash && <Notice tone="ok">{flash}</Notice>}
      {error && <Notice tone="error">{errorText(error, "the eligible list")}</Notice>}

      <Panel
        title="Eligible list"
        meta={people ? `${plural(people.length, "person", "people")} · ${linked} on the Hub` : undefined}
      >
        <div className="space-y-3 border-b border-surface-4 px-4 py-4 md:px-5">
          <label htmlFor="ps-people-search" className="sr-only">
            Search the list
          </label>
          <input
            id="ps-people-search"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by name or email"
            className="w-full"
          />
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by evaluation level">
            <Toggle on={level === "all"} onClick={() => setLevel("all")}>
              All
            </Toggle>
            {EVALUATION_LEVELS.map((l) => (
              <Toggle key={l.value} on={level === l.value} onClick={() => setLevel(l.value)}>
                {l.short}
              </Toggle>
            ))}
          </div>
        </div>

        {people === null ? (
          <Loading what="Loading the list" />
        ) : shown.length === 0 ? (
          <div className="p-4 md:p-5">
            <Empty title={people.length === 0 ? "No one on the list yet" : "No one matches"}>
              {people.length === 0
                ? "Add people one at a time, or import the MASTER evaluation sheet as a CSV."
                : "Try a different name or level."}
            </Empty>
          </div>
        ) : (
          <ul className="divide-y divide-surface-4">
            {shown.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => setEditing(p)}
                  // !font-sans: the global button rule sets every button in mono caps.
                  className="flex w-full min-w-0 flex-col gap-2 px-4 py-3.5 text-left !font-sans !font-normal normal-case tracking-normal hover:bg-bone md:px-5"
                >
                  <span className="flex w-full min-w-0 items-start justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block truncate text-[15px] font-semibold text-ink">{p.display_name}</span>
                      <span className="mt-0.5 block truncate text-[12.5px] text-[color:var(--text-tertiary)]">
                        {p.current_team ?? "No team yet"}
                        {p.email ? ` · ${p.email}` : ""}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <LevelBadge level={p.evaluation_level} />
                      {p.user_id ? <Tag tone="good">On the Hub</Tag> : <Tag>No account</Tag>}
                    </span>
                  </span>
                  {p.cleared_positions.length > 0 && (
                    <span className="flex flex-wrap gap-1">
                      {p.cleared_positions.map((id) => (
                        <Tag key={id}>{positionLabel(id)}</Tag>
                      ))}
                    </span>
                  )}
                  {p.carry_over_notes && (
                    <span className="block border-l-2 border-yellow pl-2.5 text-[12.5px] leading-[1.5] text-[color:var(--text-secondary)]">
                      {p.carry_over_notes}
                    </span>
                  )}
                  {!p.eligible && <Tag tone="warn">Not eligible this rotation</Tag>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <PersonEditor
        person={editing}
        onClose={() => setEditing(null)}
        onSaved={(msg) => {
          setEditing(null);
          setFlash(msg);
          void load();
        }}
      />
      <CsvImport
        open={importing}
        people={people ?? []}
        onClose={() => setImporting(false)}
        onDone={(msg) => {
          setImporting(false);
          setFlash(msg);
          void load();
        }}
      />
    </div>
  );
}
