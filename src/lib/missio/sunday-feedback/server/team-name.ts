/**
 * missio_sunday_feedback_invites.team_name (472): text NOT NULL with the
 * named CHECK missio_sunday_feedback_invites_team_name_len (Data @ d4da6f84):
 *
 *   team_name = btrim(team_name, WS)
 *   AND char_length(team_name) BETWEEN 1 AND 120
 *   AND translate(team_name, WS, '') <> ''
 *
 * WS = space, tab, LF, CR, NBSP, U+200B, U+200C, U+200D, U+2060, U+FEFF.
 *
 * The normaliser is Hub Review's corrected one (fuzzed with 20,010 inputs
 * against d4da6f84; 0 rejections). cleanTeamName:
 *   - drops NUL, turns lone surrogates into U+FFFD, NFC-normalises;
 *   - collapses runs of JS \s to one space;
 *   - trims EDGE (JS \s, which already covers space, tab, LF, CR, NBSP and
 *     U+FEFF, plus U+200B, U+200C, U+200D, U+2060) from both ends;
 *   - keeps at most 120 code points (Postgres char_length counts code
 *     points; a ZWJ emoji sequence may come apart), then trims EDGE again.
 * A non-empty result starts and ends outside EDGE ⊇ WS, so all three parts
 * of the CHECK hold.
 */
export const TEAM_NAME_MAX = 120;

/** 472's WS set: space, tab, LF, CR, NBSP, U+200B–U+200D, U+2060, U+FEFF. */
export const TEAM_NAME_DB_WS = " \t\n\r\u00A0\u200B\u200C\u200D\u2060\uFEFF";

const EDGE = /^[\s\u200b\u200c\u200d\u2060]+|[\s\u200b\u200c\u200d\u2060]+$/gu;

/** The normalised name, or null when nothing usable is left. */
export function cleanTeamName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s0 = raw
    .replace(/\u0000/g, "")
    .replace(/[\uD800-\uDFFF]/gu, "\uFFFD")
    .normalize("NFC")
    .replace(/\s+/gu, " ")
    .replace(EDGE, "");
  const s = [...s0].slice(0, TEAM_NAME_MAX).join("").replace(EDGE, "");
  return s || null;
}

/** The fallback stored when neither name is usable. */
export const fallbackTeamName = (pcoTeamId: string): string => `PCO team ${pcoTeamId}`;
const FALLBACK = /^PCO team [0-9]{1,20}$/;

/** team_name for an invite insert: the live PCO name, else the team map's name, else "PCO team <id>". */
export const inviteTeamName = (pcoName: unknown, pcoTeamId: string, mapName?: unknown): string =>
  cleanTeamName(pcoName) ?? cleanTeamName(mapName) ?? fallbackTeamName(pcoTeamId);

/** 472's team_name CHECK (and NOT NULL), in JS. Tests and the memory store use it. */
export function teamNameMeetsDbCheck(value: string | null | undefined): boolean {
  if (typeof value !== "string") return false;
  const ws = new Set(TEAM_NAME_DB_WS);
  const chars = [...value];
  let start = 0;
  let end = chars.length;
  while (start < end && ws.has(chars[start])) start += 1;
  while (end > start && ws.has(chars[end - 1])) end -= 1;
  return start === 0 && end === chars.length && chars.length >= 1 && chars.length <= TEAM_NAME_MAX && chars.some((c) => !ws.has(c));
}

/** The stored name for display, or null when it's only the "PCO team <id>" fallback. */
export function storedTeamName(teamName: string | null | undefined): string | null {
  const name = cleanTeamName(teamName);
  return name && !FALLBACK.test(name) ? name : null;
}
