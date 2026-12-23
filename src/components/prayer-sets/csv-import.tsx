"use client";

/**
 * Import evaluation levels from the MASTER sheet (CSV export).
 *
 * Parsed in the browser. Each row is matched to the list by email, then by
 * name; a match is updated (PATCH), anything else is added (POST) as a person
 * without a Hub account. Nothing is sent until the preview is confirmed.
 */

import { useMemo, useState } from "react";
import { Drawer } from "@/components/ffsa/client";
import { call, errorText } from "./api";
import { levelFromText, levelLabel, parseCsv, plural, positionLabel, positionsFromText } from "./format";
import { Btn, DrawerFooter, Field, Notice, Tag } from "./ui";
import type { EvaluationLevel, Person } from "./types";

type Row = {
  line: number;
  display_name: string;
  email: string | null;
  evaluation_level: EvaluationLevel | null;
  levelText: string;
  cleared_positions: string[];
  current_team: string | null;
  match: Person | null;
};

/**
 * What a CSV row changes on a matched person. Only the columns the sheet
 * actually gave are considered, and only when their value differs from what's
 * stored, so an import never blanks or rewrites something set by hand. An
 * empty result means nothing to send: Hub Backend answers 400 "Nothing to
 * update" to PATCH {}.
 */
export function csvUpdateBody(r: Pick<Row, "evaluation_level" | "cleared_positions" | "current_team">, match: Person) {
  const body: Record<string, unknown> = {};
  if (r.evaluation_level && r.evaluation_level !== match.evaluation_level) body.evaluation_level = r.evaluation_level;
  if (r.cleared_positions.length && !sameSet(r.cleared_positions, match.cleared_positions)) {
    body.cleared_positions = r.cleared_positions;
  }
  if (r.current_team && r.current_team !== match.current_team) body.current_team = r.current_team;
  return body;
}

function sameSet(a: string[], b: string[]): boolean {
  const x = [...new Set(a)].sort();
  const y = [...new Set(b)].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

const HEADERS = {
  name: ["name", "full name", "display name", "person"],
  first: ["first name", "first", "firstname"],
  last: ["last name", "surname", "last", "lastname"],
  email: ["email", "email address", "e-mail"],
  level: ["level", "evaluation level", "evaluation", "eval level", "placement", "placed at"],
  positions: ["positions", "position", "roles", "role", "cleared", "cleared positions", "instrument", "instruments"],
  team: ["team", "current team"],
};

function findCol(header: string[], names: string[]): number {
  return header.findIndex((h) => names.includes(h.trim().toLowerCase()));
}

function buildRows(text: string, people: Person[]): { rows: Row[]; problem: string | null } {
  const grid = parseCsv(text);
  if (grid.length < 2) return { rows: [], problem: "Add a header row and at least one person." };
  const header = grid[0];
  const col = {
    name: findCol(header, HEADERS.name),
    first: findCol(header, HEADERS.first),
    last: findCol(header, HEADERS.last),
    email: findCol(header, HEADERS.email),
    level: findCol(header, HEADERS.level),
    positions: findCol(header, HEADERS.positions),
    team: findCol(header, HEADERS.team),
  };
  if (col.name < 0 && col.first < 0) return { rows: [], problem: "Couldn't find a Name column." };
  if (col.level < 0) return { rows: [], problem: "Couldn't find a Level column." };
  const byEmail = new Map(people.filter((p) => p.email).map((p) => [p.email!.toLowerCase(), p]));
  const byName = new Map(people.map((p) => [p.display_name.trim().toLowerCase(), p]));
  const rows: Row[] = [];
  grid.slice(1).forEach((cells, i) => {
    const get = (c: number) => (c >= 0 ? (cells[c] ?? "").trim() : "");
    const name = get(col.name) || [get(col.first), get(col.last)].filter(Boolean).join(" ");
    if (!name) return;
    const email = get(col.email).toLowerCase() || null;
    const levelText = get(col.level);
    rows.push({
      line: i + 2,
      display_name: name.slice(0, 120),
      email,
      evaluation_level: levelFromText(levelText),
      levelText,
      cleared_positions: positionsFromText(get(col.positions)),
      current_team: get(col.team) || null,
      match: (email && byEmail.get(email)) || byName.get(name.toLowerCase()) || null,
    });
  });
  return { rows, problem: rows.length ? null : "No people found under the header row." };
}

export function CsvImport({
  open,
  people,
  onClose,
  onDone,
}: {
  open: boolean;
  people: Person[];
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [failed, setFailed] = useState<{ name: string; why: string }[]>([]);
  const parsed = useMemo(() => (text.trim() ? buildRows(text, people) : null), [text, people]);
  const rows = parsed?.rows ?? [];
  const updates = rows.filter((r) => r.match).length;

  async function onFile(f: File | undefined) {
    if (!f) return;
    setText(await f.text());
    setFailed([]);
  }

  async function run() {
    setBusy(true);
    setFailed([]);
    const bad: { name: string; why: string }[] = [];
    let i = 0;
    let updated = 0;
    let added = 0;
    let unchanged = 0;
    for (const r of rows) {
      if (r.match) {
        const body = csvUpdateBody(r, r.match);
        if (Object.keys(body).length === 0) {
          unchanged++;
          setProgress(++i);
          continue;
        }
        const res = await call(`/api/prayer-sets/people/${r.match.id}`, { method: "PATCH", body });
        if (res.ok) updated++;
        else bad.push({ name: r.display_name, why: errorText(res.error, "this person") });
      } else {
        // Only the columns the sheet actually gave are sent.
        const body: Record<string, unknown> = {};
        if (r.evaluation_level) body.evaluation_level = r.evaluation_level;
        if (r.cleared_positions.length) body.cleared_positions = r.cleared_positions;
        if (r.current_team) body.current_team = r.current_team;
        const res = await call("/api/prayer-sets/people", {
          method: "POST",
          body: { display_name: r.display_name, email: r.email, eligible: true, ...body },
        });
        if (res.ok) added++;
        else bad.push({ name: r.display_name, why: errorText(res.error, "this person") });
      }
      setProgress(++i);
    }
    setBusy(false);
    setFailed(bad);
    if (bad.length === 0) {
      setText("");
      setProgress(0);
      const parts = [`${updated} updated`, `${added} added`];
      if (unchanged) parts.push(`${unchanged} unchanged`);
      onDone(`Imported ${plural(rows.length, "row")}: ${parts.join(", ")}.`);
    }
  }

  return (
    <Drawer open={open} onClose={onClose} label="Import from the MASTER sheet">
      <div className="space-y-5 px-5 py-5">
        <p className="text-[14px] leading-[1.55] text-[color:var(--text-secondary)]">
          Export the Musical eval MASTER sheet as CSV. It needs a <strong>Name</strong> and a <strong>Level</strong>{" "}
          column. Email, Positions and Team are used when they&rsquo;re there.
        </p>
        <Field label="CSV file" htmlFor="ps-csv-file">
          <input
            id="ps-csv-file"
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => void onFile(e.target.files?.[0])}
            className="w-full"
          />
        </Field>
        <Field label="Or paste it here" htmlFor="ps-csv-text">
          <textarea
            id="ps-csv-text"
            rows={4}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={"Name,Email,Level,Positions\nThandi M,thandi@example.com,Prayer sets,Vocals"}
            className="w-full font-mono text-[12px]"
          />
        </Field>

        {parsed?.problem && <Notice tone="error">{parsed.problem}</Notice>}

        {rows.length > 0 && (
          <div className="border border-ink">
            <div className="section-bar">
              <span className="section-bar-title">Preview</span>
              <span className="section-bar-meta">
                {updates} update · {rows.length - updates} new
              </span>
            </div>
            <ul className="divide-y divide-surface-4">
              {rows.map((r) => (
                <li key={r.line} className="space-y-1.5 px-4 py-3">
                  <div className="flex min-w-0 items-start justify-between gap-3">
                    <span className="min-w-0 truncate text-[14px] font-semibold text-ink">{r.display_name}</span>
                    {r.match ? <Tag>Update</Tag> : <Tag tone="good">New</Tag>}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {r.evaluation_level ? (
                      <Tag>{levelLabel(r.evaluation_level)}</Tag>
                    ) : (
                      <Tag tone="warn">{r.levelText ? `Level “${r.levelText.slice(0, 24)}” not recognised` : "No level"}</Tag>
                    )}
                    {r.cleared_positions.map((p) => (
                      <Tag key={p}>{positionLabel(p)}</Tag>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {busy && (
          <Notice tone="info">
            Importing {progress} of {rows.length}…
          </Notice>
        )}
        {failed.length > 0 && (
          <Notice tone="error">
            {plural(failed.length, "row")} didn&rsquo;t import:
            <ul className="mt-1.5 list-disc pl-5">
              {failed.map((f) => (
                <li key={f.name}>
                  {f.name}: {f.why}
                </li>
              ))}
            </ul>
          </Notice>
        )}
      </div>
      <DrawerFooter>
        <Btn tone="quiet" onClick={onClose}>
          Cancel
        </Btn>
        <Btn onClick={run} disabled={busy || rows.length === 0}>
          {busy ? "Importing…" : rows.length ? `Import ${plural(rows.length, "row")}` : "Import"}
        </Btn>
      </DrawerFooter>
    </Drawer>
  );
}
