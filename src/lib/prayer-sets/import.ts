// Bulk import of the eligible list (Musical eval MASTER sheet → prayer_set_people).
//
// Accepts CSV text or a JSON list. Column names are matched loosely
// ("Name", "Full name", "Level", "Evaluation level", "Roles", …) and the
// MASTER sheet's words are mapped onto the schema's values:
//   level      Devo sets → devo, Prayer sets → prayer_set,
//              Ministry Nights → ministry_night, Events → event
//   positions  WL / Worship Leader, Vocals, Acoustic, Keys / Piano, Bass,
//              Cajon, MD, Violin / Strings  (split on ; | / or ,)

import { EVALUATION_LEVELS, type EvaluationLevel } from "./constants";
import { parseCsv } from "./csv";

export type ImportRow = Record<string, unknown>;

const HEADER_ALIASES: Record<string, string> = {
  name: "display_name",
  "full name": "display_name",
  "display name": "display_name",
  display_name: "display_name",
  person: "display_name",
  email: "email",
  "email address": "email",
  level: "evaluation_level",
  "evaluation level": "evaluation_level",
  evaluation_level: "evaluation_level",
  "eval level": "evaluation_level",
  positions: "cleared_positions",
  position: "cleared_positions",
  roles: "cleared_positions",
  role: "cleared_positions",
  "cleared positions": "cleared_positions",
  cleared_positions: "cleared_positions",
  team: "current_team",
  "current team": "current_team",
  current_team: "current_team",
  "in pco": "in_pco",
  in_pco: "in_pco",
  "on pco": "in_pco",
  "planning center": "in_pco",
  eligible: "eligible",
  "pco id": "pco_person_id",
  "pco person id": "pco_person_id",
  pco_person_id: "pco_person_id",
  notes: "carry_over_notes",
  "carry over notes": "carry_over_notes",
  "carry-over notes": "carry_over_notes",
  carry_over_notes: "carry_over_notes",
};

function canonicalHeader(h: string): string | null {
  const k = h.trim().toLowerCase().replace(/\s+/g, " ");
  return HEADER_ALIASES[k] ?? null;
}

export function normaliseLevel(raw: unknown): EvaluationLevel | null | "invalid" {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (s === "") return null;
  if ((EVALUATION_LEVELS as readonly string[]).includes(s)) return s as EvaluationLevel;
  if (/^devo/.test(s)) return "devo";
  if (/^prayer_?set/.test(s)) return "prayer_set";
  if (/^ministry_?night/.test(s)) return "ministry_night";
  if (/^event/.test(s)) return "event";
  return "invalid";
}

const POSITION_ALIASES: Record<string, string> = {
  wl: "worship_leader",
  "worship leader": "worship_leader",
  "worship lead": "worship_leader",
  worship_leader: "worship_leader",
  leader: "worship_leader",
  vocals: "vocals",
  vocal: "vocals",
  vox: "vocals",
  bv: "vocals",
  acoustic: "acoustic",
  "acoustic guitar": "acoustic",
  guitar: "acoustic",
  keys: "keys",
  piano: "keys",
  "piano / keys": "keys",
  keyboard: "keys",
  bass: "bass_guitar",
  "bass guitar": "bass_guitar",
  bass_guitar: "bass_guitar",
  cajon: "cajon",
  cajón: "cajon",
  md: "md",
  "music director": "md",
  violin: "violin",
  strings: "violin",
};

/** Map MASTER-sheet position words to position ids. Unknown words come back in `unknown`. */
export function normalisePositions(
  raw: unknown,
  knownIds: ReadonlySet<string>
): { ids: string[]; unknown: string[] } {
  const parts: string[] = Array.isArray(raw)
    ? raw.map(String)
    : typeof raw === "string"
      ? raw.split(/[;|,]|\s\/\s/)
      : [];
  const ids: string[] = [];
  const unknown: string[] = [];
  for (const p of parts) {
    const k = p.trim().toLowerCase().replace(/\s+/g, " ");
    if (!k) continue;
    const id = knownIds.has(k) ? k : POSITION_ALIASES[k];
    if (id && knownIds.has(id)) {
      if (!ids.includes(id)) ids.push(id);
    } else unknown.push(p.trim());
  }
  return { ids, unknown };
}

function parseBool(raw: unknown): boolean | undefined | "invalid" {
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw === "boolean") return raw;
  const s = String(raw).trim().toLowerCase();
  if (["y", "yes", "true", "1", "x", "✓"].includes(s)) return true;
  if (["n", "no", "false", "0"].includes(s)) return false;
  return "invalid";
}

/** CSV text → loose rows keyed by canonical column. Unrecognised columns are dropped. */
export function csvToImportRows(text: string): { rows: ImportRow[]; columns: string[] } {
  const table = parseCsv(text);
  if (table.length === 0) return { rows: [], columns: [] };
  const header = table[0].map(canonicalHeader);
  const rows = table.slice(1).map((cells) => {
    const r: ImportRow = {};
    header.forEach((col, i) => {
      if (col && cells[i] !== undefined && r[col] === undefined) r[col] = cells[i];
    });
    return r;
  });
  return { rows, columns: header.filter((c): c is string => !!c) };
}

/**
 * Turn one loose import row (CSV or JSON) into person fields in the API's
 * shape, ready for parsePersonFields. MASTER-sheet words are mapped; unknown
 * position words are reported, not silently dropped.
 */
export function importRowToPersonInput(
  row: ImportRow,
  knownIds: ReadonlySet<string>
): { ok: true; value: Record<string, unknown>; warnings: string[] } | { ok: false; error: string } {
  const out: Record<string, unknown> = {};
  const warnings: string[] = [];
  const name = typeof row.display_name === "string" ? row.display_name.trim() : "";
  if (!name) return { ok: false, error: "Missing name" };
  out.display_name = name;
  if (row.email !== undefined && String(row.email).trim() !== "") out.email = String(row.email);
  if (row.evaluation_level !== undefined) {
    const lvl = normaliseLevel(row.evaluation_level);
    if (lvl === "invalid") return { ok: false, error: `Unknown level "${String(row.evaluation_level)}"` };
    out.evaluation_level = lvl;
  }
  if (row.cleared_positions !== undefined) {
    const { ids, unknown } = normalisePositions(row.cleared_positions, knownIds);
    out.cleared_positions = ids;
    if (unknown.length) warnings.push(`Unknown positions ignored: ${unknown.join(", ")}`);
  }
  for (const k of ["in_pco", "eligible"] as const) {
    const b = parseBool(row[k]);
    if (b === "invalid") return { ok: false, error: `${k} must be yes or no` };
    if (b !== undefined) out[k] = b;
  }
  for (const k of ["current_team", "pco_person_id", "carry_over_notes"] as const) {
    if (row[k] !== undefined && String(row[k]).trim() !== "") out[k] = String(row[k]);
  }
  if (row.user_id !== undefined) out.user_id = row.user_id;
  return { ok: true, value: out, warnings };
}
