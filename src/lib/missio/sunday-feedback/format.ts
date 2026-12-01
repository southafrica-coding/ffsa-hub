const CELEBRATE_SEP = " — ";

/** Pack the mockup’s name + note into 472’s single celebrate_followup column. */
export function formatCelebrateFollowup(name: string | null | undefined, note: string | null | undefined): string | null {
  const person = name?.trim() ?? "";
  const detail = note?.trim() ?? "";
  if (person && detail) return `${person}${CELEBRATE_SEP}${detail}`;
  if (person) return person;
  if (detail) return detail;
  return null;
}

export function parseCelebrateFollowup(value: string | null | undefined): { name: string; note: string } {
  const raw = value?.trim() ?? "";
  if (!raw) return { name: "", note: "" };
  const at = raw.indexOf(CELEBRATE_SEP);
  if (at === -1) return { name: raw, note: "" };
  return { name: raw.slice(0, at).trim(), note: raw.slice(at + CELEBRATE_SEP.length).trim() };
}

/** Trims, then keeps at most `max` characters counted as code points (Postgres length()), never inside a surrogate pair. Per code point, not grapheme: a ZWJ emoji sequence cut at the limit stays valid but comes apart. */
export function clipText(value: string | null | undefined, max: number): string | null {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return null;
  const chars = [...trimmed];
  return chars.length > max ? chars.slice(0, max).join("") : trimmed;
}

export function asRating(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > 5) return null;
  return n;
}
