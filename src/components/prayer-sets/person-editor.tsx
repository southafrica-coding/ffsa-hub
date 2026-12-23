"use client";

/** Add or edit one person on the eligible list (POST / PATCH /api/prayer-sets/people). */

import { useEffect, useState } from "react";
import { Drawer } from "@/components/ffsa/client";
import { call, errorText, type ApiError } from "./api";
import { DEFAULT_POSITIONS, EVALUATION_LEVELS, TEAM_OPTIONS } from "./format";
import { Btn, DrawerFooter, Field, Group, Notice, Toggle } from "./ui";
import type { EvaluationLevel, Person } from "./types";

type Draft = {
  display_name: string;
  email: string;
  evaluation_level: EvaluationLevel | "";
  cleared_positions: string[];
  current_team: string;
  carry_over_notes: string;
  eligible: boolean;
};

const blank: Draft = {
  display_name: "",
  email: "",
  evaluation_level: "prayer_set",
  cleared_positions: [],
  current_team: "",
  carry_over_notes: "",
  eligible: true,
};

export function PersonEditor({
  person,
  onClose,
  onSaved,
}: {
  person: Person | "new" | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [d, setD] = useState<Draft>(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [missing, setMissing] = useState(false);
  const isNew = person === "new";

  useEffect(() => {
    setError(null);
    setMissing(false);
    if (!person || person === "new") setD(blank);
    else
      setD({
        display_name: person.display_name,
        email: person.email ?? "",
        evaluation_level: person.evaluation_level ?? "",
        cleared_positions: person.cleared_positions,
        current_team: person.current_team ?? "",
        carry_over_notes: person.carry_over_notes ?? "",
        eligible: person.eligible,
      });
  }, [person]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const teamOptions =
    d.current_team && !TEAM_OPTIONS.includes(d.current_team) ? [d.current_team, ...TEAM_OPTIONS] : TEAM_OPTIONS;

  async function save() {
    const name = d.display_name.trim();
    if (!name) {
      setMissing(true);
      return;
    }
    setBusy(true);
    setError(null);
    const body = {
      display_name: name,
      email: d.email.trim().toLowerCase() || null,
      evaluation_level: d.evaluation_level || null,
      cleared_positions: d.cleared_positions,
      current_team: d.current_team || null,
      carry_over_notes: d.carry_over_notes.trim() || null,
      eligible: d.eligible,
    };
    const r = isNew
      ? await call("/api/prayer-sets/people", { method: "POST", body })
      : await call(`/api/prayer-sets/people/${(person as Person).id}`, { method: "PATCH", body });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onSaved(isNew ? `${name} added to the list.` : `${name} saved.`);
  }

  return (
    <Drawer open={!!person} onClose={onClose} label={isNew ? "Add a person" : "Edit person"}>
      <div className="space-y-5 px-5 py-5">
        {person && person !== "new" && (
          <Notice tone="info">
            {person.user_id ? "Linked to a Hub account." : "Not on the Hub. They can still be scheduled."}
          </Notice>
        )}
        <Field label="Name" htmlFor="ps-p-name">
          <input
            id="ps-p-name"
            value={d.display_name}
            onChange={(e) => set("display_name", e.target.value)}
            className="w-full"
            autoComplete="off"
            aria-invalid={missing && !d.display_name.trim()}
          />
          {missing && !d.display_name.trim() && (
            <p className="mt-1.5 text-[12.5px] text-destructive">Add a name.</p>
          )}
        </Field>
        <Field label="Email" htmlFor="ps-p-email" hint="Optional. Used to match imports and Hub accounts.">
          <input
            id="ps-p-email"
            type="email"
            inputMode="email"
            value={d.email}
            onChange={(e) => set("email", e.target.value)}
            className="w-full"
            autoComplete="off"
          />
        </Field>
        <Field label="Evaluation level" htmlFor="ps-p-level">
          <select
            id="ps-p-level"
            value={d.evaluation_level}
            onChange={(e) => set("evaluation_level", e.target.value as Draft["evaluation_level"])}
            className="min-h-11 w-full"
          >
            <option value="">No level yet</option>
            {EVALUATION_LEVELS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </Field>
        <Group legend="Cleared positions">
          <div className="grid grid-cols-2 gap-1.5">
            {DEFAULT_POSITIONS.map((p) => {
              const on = d.cleared_positions.includes(p.id);
              return (
                <Toggle
                  key={p.id}
                  on={on}
                  className="justify-start"
                  onClick={() =>
                    set(
                      "cleared_positions",
                      on ? d.cleared_positions.filter((x) => x !== p.id) : [...d.cleared_positions, p.id]
                    )
                  }
                >
                  {p.label}
                </Toggle>
              );
            })}
          </div>
        </Group>
        <Field label="Current team" htmlFor="ps-p-team">
          <select
            id="ps-p-team"
            value={d.current_team}
            onChange={(e) => set("current_team", e.target.value)}
            className="min-h-11 w-full"
          >
            <option value="">Not set</option>
            {teamOptions.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Carry-over notes"
          htmlFor="ps-p-notes"
          hint="Only managers see these. They stay for the next rotation."
        >
          <textarea
            id="ps-p-notes"
            rows={3}
            value={d.carry_over_notes}
            onChange={(e) => set("carry_over_notes", e.target.value)}
            placeholder="e.g. Steps back after the first 4 weeks"
            className="w-full"
          />
        </Field>
        <label className="flex min-h-11 cursor-pointer items-center gap-3">
          <input
            type="checkbox"
            checked={d.eligible}
            onChange={(e) => set("eligible", e.target.checked)}
            className="h-5 w-5 shrink-0 accent-ink"
          />
          <span className="text-[14px] text-ink">Eligible for prayer sets</span>
        </label>
        {error && <Notice tone="error">{errorText(error, "this person")}</Notice>}
      </div>
      <DrawerFooter>
        <Btn tone="quiet" onClick={onClose}>
          Cancel
        </Btn>
        <Btn onClick={save} disabled={busy}>
          {busy ? "Saving…" : isNew ? "Add to list" : "Save"}
        </Btn>
      </DrawerFooter>
    </Drawer>
  );
}
