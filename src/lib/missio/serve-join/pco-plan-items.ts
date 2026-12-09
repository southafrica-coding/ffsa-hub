import "server-only";
import { NextResponse } from "next/server";
import { MISSIO_SUNDAYS_ACCESS_ROLES } from "@/components/missio/access";
import { isIsoDate } from "@/lib/missio/calendar/dates";
import { MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";
import { isPcoSundaysEnabled } from "./flags";
import { pcoBasicAuth } from "./pco-client";
import {
  DEFAULT_PCO_SUNDAYS_CONFIG,
  PCO_SERVICES,
  PCO_SUNDAY_CACHE_TTL_MS,
  PCO_SUNDAY_FAILURE_TTL_MS,
  PcoServicesUnavailableError,
  loadPcoSundaysConfig,
  pcoGet,
  pcoGetAll,
  planFromResource,
  realClock,
  relId,
  relIds,
  sharedLimiter,
  str,
  type Clock,
  type ListBody,
  type LoadSundayOptions,
  type PcoServiceTime,
  type Resource,
} from "./pco-services";

/**
 * Read-only Planning Center run sheet for one Missio Sunday plan (items, plan
 * notes, service times). GET only. Items carry no people; item assignments are
 * deferred. Names that appear in notes are reduced to first name plus last
 * initial. Phone numbers and emails are stripped. Person ids are never returned.
 *
 * HTTP and page surfaces must call loadMissioSundayRunSheet, which keeps the
 * /missio Sundays role gate and the not_configured / disabled / unavailable
 * behaviour. The ungated reader stays private to this module so only that
 * gated loader (and the run-sheet route that uses it) can reach Planning Center.
 */

const JOHANNESBURG = "Africa/Johannesburg";
const SERVICE_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type RunSheetItemKind = "header" | "item" | "song";
export type RunSheetServicePosition = "pre" | "during" | "post";

export type RunSheetNote = {
  category: string;
  content: string;
};

export type RunSheetSong = {
  key: string | null;
  arrangementName: string | null;
  author: string | null;
};

export type RunSheetItem = {
  id: string;
  kind: RunSheetItemKind;
  title: string;
  description: string | null;
  lengthSeconds: number | null;
  servicePosition: RunSheetServicePosition;
  /** Present for songs; null for headers and regular items. */
  song: RunSheetSong | null;
  notes: RunSheetNote[];
};

export type RunSheetPlan = {
  pcoPlanId: string;
  /** Civil date of the service in Africa/Johannesburg. */
  serviceDate: string;
  title: string | null;
  seriesTitle: string | null;
  /** The first service time (kind = service), ISO UTC; null if none. */
  startsAt: string | null;
  /** PCO plan updated_at, or null if PCO omitted it. Never the read time. */
  updatedAt: string | null;
  notes: RunSheetNote[];
  times: PcoServiceTime[];
};

export type RunSheet = {
  plan: RunSheetPlan;
  /** Plan order (PCO sequence, then list order). The UI computes running times. */
  items: RunSheetItem[];
  /** When this payload was read from PCO (ISO UTC). Separate from plan.updatedAt. */
  fetchedAt: string;
};

export type RunSheetStatus = "ok" | "disabled" | "not_configured" | "no_upcoming_plan" | "unavailable";

export type RunSheetResult = {
  status: RunSheetStatus;
  serviceTypeId: string;
  runSheet: RunSheet | null;
  fetchedAt: string | null;
};

export type LoadRunSheetOptions = LoadSundayOptions & {
  /** YYYY-MM-DD in Africa/Johannesburg. Omitted = the next upcoming plan. */
  serviceDate?: string | null;
};

// --- pure helpers ------------------------------------------------------------

/** Civil date in Africa/Johannesburg from an ISO timestamp. */
export function civilDateInJohannesburg(iso: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: JOHANNESBURG,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}

export function normalizeItemKind(value: unknown): RunSheetItemKind {
  const kind = String(value ?? "").toLowerCase();
  if (kind === "song") return "song";
  if (kind === "header") return "header";
  return "item";
}

export function normalizeServicePosition(value: unknown): RunSheetServicePosition {
  const position = String(value ?? "").toLowerCase();
  if (position === "pre" || position === "post") return position;
  return "during";
}

export function lengthSecondsOf(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

/** First name plus last initial: "Gabriel Strydom" → "Gabriel S.". A single word is left as-is. */
export function shortPersonName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0]!;
  const initial = parts[parts.length - 1]!.charAt(0);
  return initial ? `${parts[0]} ${initial.toUpperCase()}.` : parts[0]!;
}

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// E.164, 00-prefix, common spaced/dashed local numbers. Leaves times like 09:30 alone.
const PHONE_RE =
  /(?:\+\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-])\d{3,4}[\s.-]\d{3,4}(?:\s*(?:ext|x|ext\.)\s*\d+)?|\+\d{7,15}\b|\b00\d{7,15}\b|\b0\d{2}[\s.-]?\d{3}[\s.-]?\d{4}\b/gi;

export function stripPhonesAndEmails(value: string): string {
  return value.replace(EMAIL_RE, " ").replace(PHONE_RE, " ").replace(/[ \t]+\n/g, "\n").replace(/[^\S\n]{2,}/g, " ").trim();
}

/** Trailing punctuation often stuck to a URL at the end of a sentence. */
const TRAILING_URL_PUNCT = /[),.;:!?]+$/;

/**
 * Contact, maps, and profile URLs we never want in a run sheet. Schemes tel /
 * sms / mailto are always dropped (including a leftover "mailto:" after the
 * address was already stripped). Hosts: WhatsApp, Google/Apple Maps, Facebook,
 * Instagram, LinkedIn, X/Twitter, and Planning Center people/profile pages.
 * Other https links (a lyric video, a doc) are left alone.
 */
export function isContactUrl(token: string): boolean {
  const raw = token.trim().replace(TRAILING_URL_PUNCT, "");
  if (!raw) return false;
  if (/^(mailto|tel|sms):/i.test(raw)) return true;
  const rest = raw.replace(/^(https?:\/\/|\/\/)/i, "").replace(/^www\./i, "");
  const slash = rest.search(/[/?#]/);
  const host = (slash === -1 ? rest : rest.slice(0, slash)).toLowerCase().replace(/\.$/, "");
  const path = (slash === -1 ? "" : rest.slice(slash)).toLowerCase();
  if (!host) return false;
  if (host === "wa.me" || host.endsWith(".wa.me")) return true;
  if (host === "api.whatsapp.com" || host === "whatsapp.com" || host.endsWith(".whatsapp.com")) return true;
  if (host === "maps.apple.com" || host.endsWith(".maps.apple.com")) return true;
  if (host === "maps.app.goo.gl") return true;
  if (host === "goo.gl" && path.startsWith("/maps")) return true;
  if (host === "maps.google.com" || host.startsWith("maps.google.") || (/^google\./.test(host) && path.startsWith("/maps"))) return true;
  if (
    host === "facebook.com" ||
    host.endsWith(".facebook.com") ||
    host === "fb.com" ||
    host === "fb.me" ||
    host.endsWith(".fb.com")
  ) {
    return true;
  }
  if (host === "instagram.com" || host.endsWith(".instagram.com") || host === "instagr.am") return true;
  if (host === "linkedin.com" || host.endsWith(".linkedin.com") || host === "lnkd.in") return true;
  if (host === "x.com" || host.endsWith(".x.com") || host === "twitter.com" || host.endsWith(".twitter.com")) return true;
  if (host === "people.planningcenteronline.com") return true;
  if (host.endsWith("planningcenteronline.com") && /\/(people|profiles|me)(\/|$|\?)/.test(path)) return true;
  if (host === "api.planningcenteronline.com" && path.includes("/people")) return true;
  return false;
}

const URLISH =
  /(?:mailto|tel|sms):[^\s<>]*|(?:\bhttps?:\/\/|(?<![\w:/])\/\/)[^\s<>]+|\bwww\.[^\s<>]+|\b(?:wa\.me|api\.whatsapp\.com|maps\.google\.[a-z.]+|maps\.app\.goo\.gl|goo\.gl\/maps|maps\.apple\.com|(?:(?:www|m|mobile)\.)?(?:facebook|instagram|linkedin|twitter)\.com|fb\.com|fb\.me|instagr\.am|lnkd\.in|x\.com|people\.planningcenteronline\.com|api\.planningcenteronline\.com|(?:[a-z.]+\.)?planningcenteronline\.com\/(?:people|profiles|me))[^\s<>]*/gi;

/** Hard cap on notes, titles and other free text after scrubbing. PCO fields are far shorter. */
export const SCRUB_FREE_TEXT_MAX_CHARS = 10_000;
/** Read a little past the cap, drop a trailing partial token if we cut mid-way, then clip the scrubbed result. */
const SCRUB_FREE_TEXT_READ_CHARS = SCRUB_FREE_TEXT_MAX_CHARS + 2_000;

/** A markdown link or image: [text](target "title"). The target is group 1.
 *  Link text and title are length-bounded so a long run of unmatched '[' is linear.
 *  Longer labels are cleaned up by dropDanglingMarkdownLinks after the URL is stripped. */
const MARKDOWN_LINK = /!?\[[^\]\n]{0,200}\]\(\s*<?([^)\s>]{1,2000})>?(?:\s+"[^"\n]{0,200}")?\s*\)/g;

/**
 * Drop a markdown link remnant whose target is already gone: [label](,
 * [label]( "title"), or a leftover "title"), including labels longer than
 * the regex bound. One forward pass, remembering the last '[' on the line,
 * so a long run of "x](" stays linear.
 */
function dropDanglingMarkdownLinks(value: string): string {
  let result = "";
  let lastOpen = -1;
  let i = 0;
  const n = value.length;
  while (i < n) {
    const ch = value[i]!;
    if (ch === "\n") {
      lastOpen = -1;
      result += ch;
      i += 1;
      continue;
    }
    if (ch === "[") {
      lastOpen = result.length;
      result += ch;
      i += 1;
      continue;
    }
    if (ch === "]" && value[i + 1] === "(") {
      let j = i + 2;
      const first = value[j] ?? "";
      // A stripped target leaves whitespace, punctuation, the end, or a leftover "title".
      let gone = first === "" || /[\s.,;:!?)]/.test(first) || first === '"';
      while (j < n && (value[j] === " " || value[j] === "\t")) j += 1;
      if (value[j] === '"') {
        const endQuote = value.indexOf('"', j + 1);
        if (endQuote !== -1 && !value.slice(j + 1, endQuote).includes("\n")) {
          j = endQuote + 1;
          while (j < n && (value[j] === " " || value[j] === "\t")) j += 1;
          gone = true;
        }
      }
      if (value[j] === ")") j += 1;
      if (gone && lastOpen !== -1) {
        let start = lastOpen;
        if (start > 0 && result[start - 1] === "!") start -= 1;
        result = `${result.slice(0, start)} `;
        lastOpen = -1;
        i = j;
        continue;
      }
      result += "]";
      i += 1;
      continue;
    }
    result += ch;
    i += 1;
  }
  return result.replace(/(^|\s)"[^"\n]{0,2000}"\s*\)(?=\s|$|[.,;:!?])/g, "$1");
}

export function stripContactUrls(value: string): string {
  return dropDanglingMarkdownLinks(
    value
      // A markdown link to a contact URL goes whole (text and target), so no "[Jack](" is left behind.
      // Links to anything else (a lyric video) are left as they are.
      .replace(MARKDOWN_LINK, (match, target: string) => (isContactUrl(target) ? " " : match))
      .replace(URLISH, (match) => (isContactUrl(match) || /^(mailto|tel|sms):/i.test(match) ? " " : match)),
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[^\S\n]{2,}/g, " ")
    .trim();
}

/**
 * After a phone, email or URL is removed, drop leftover labels and punctuation
 * ("Phone .", "Email or ."), empty parentheses, doubled spaces, and dangling
 * separators, without changing ordinary wording like "band or choir".
 */
export function tidyAfterStrip(value: string): string {
  let text = value;
  for (let i = 0; i < 3; i += 1) {
    text = text.replace(/[\(\[{]\s*[\)\]}]/g, " ");
    // Safety net: a markdown link whose target was removed ("[Jack](" or a
    // long label / leftover "title"), and a bare "//" left by a protocol-relative URL.
    text = text.replace(/!?\[[^\]\n]{0,200}\]\(\s*(?=\s|$|[.,;:!?])/g, " ");
    text = dropDanglingMarkdownLinks(text);
    text = text.replace(/(^|\s)\/{2,}(?=\s|$|[.,;:!?])/g, "$1");
    text = text.replace(/\(\s*$/g, "").replace(/^\s*\)/g, "");
    text = text.replace(/\(\s*(?=[.,;:!?])/g, "");
    text = text.replace(
      /\b(?:Phone|Telephone|Tel|Mobile|Cell|Email|E-mail|Mail|WhatsApp)\b\s*[:.\-–—]?\s*(?=\b(?:or|and)\b|[.,;:!?)]|$)/gi,
      " "
    );
    text = text.replace(/\b(?:or|and)\s*(?=[.,;:!?)]|$)/gi, " ");
    text = text.replace(/\s+or\s+if\b/gi, " if");
    text = text.replace(/\s*[,;|–—](?:\s*[,;|–—])+/g, " ");
    text = text.replace(/^[\s,;|–—-]+|[\s,;|–—-]+$/g, "");
    text = text.replace(/ +([.,;:!?])/g, "$1");
    text = text.replace(/\.{2,}/g, ".");
    text = text.replace(/[ \t]+\n/g, "\n");
    text = text.replace(/[^\S\n]{2,}/g, " ");
    text = text.trim();
  }
  if (/^[.,;:!?\-–—\s]*$/.test(text)) return "";
  return text;
}

export function stripHtml(value: string): string {
  const withoutBlocks = value
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, " ")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return withoutBlocks
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[^\S\n]{2,}/g, " ")
    .replace(/ +([.,;:!?])/g, "$1")
    .trim();
}

const PARTICLE = /^(van|von|de|del|da|la|le|di|du|der|den|ter)$/i;
const NAME_WORD = /^[A-Z][a-zA-Z'’-]*$/;
// Words that look like a title-case name but are places, teams or service labels.
const NOT_A_NAME = new Set(
  [
    "hall",
    "chapel",
    "church",
    "team",
    "band",
    "service",
    "worship",
    "baptism",
    "kids",
    "volunteer",
    "volunteers",
    "sound",
    "check",
    "arrival",
    "practice",
    "break",
    "stage",
    "rows",
    "rooms",
    "sunday",
    "saturday",
    "meeting",
    "everyone",
    "after",
    "before",
    "setup",
    "set-down",
    "teardown",
    "ministry",
    "moments",
    "offering",
    "sermon",
    "welcome",
    "welcoming",
    "ushers",
    "hospitality",
    "intercession",
    "pioneering",
    "resources",
    "notes",
    "location",
    "livestream",
    "slides",
    "audio",
    "visual",
    "rehearsal",
    "prep",
    "station",
    "briefing",
    "leaders",
    "leader",
    "point",
    "people",
    "response",
    "connect",
    "building",
    "transportation",
    "inventory",
    "runsheet",
    "run",
    "sheet",
    "big",
    "feather",
    "hill",
    "missio",
    "gathering",
    "standard",
    "acoustic",
  ].map((w) => w.toLowerCase()),
);

function looksLikePersonName(phrase: string): boolean {
  const words = phrase.trim().split(/\s+/);
  if (words.length < 2 || words.length > 4) return false;
  if (!words.every((w) => NAME_WORD.test(w) || PARTICLE.test(w))) return false;
  const significant = words.filter((w) => !PARTICLE.test(w));
  if (significant.length < 2) return false;
  return significant.every((w) => !NOT_A_NAME.has(w.toLowerCase()));
}

// Word length is bounded so 12k of one capital letter stays linear (the * quantifier would backtrack the whole run).
const NAME_PHRASE = /\b[A-Z][a-zA-Z'’-]{0,40}(?:\s+(?:van|von|de|del|da|la|le|di|du|der|den|ter)\s+|\s+)[A-Z][a-zA-Z'’-]{0,40}(?:\s+[A-Z][a-zA-Z'’-]{0,40})?\b/g;

export function scrubPersonNamesInText(value: string): string {
  // A name is at least two words, so a run with no whitespace cannot match.
  if (!/\s/.test(value)) return value;
  return value.replace(NAME_PHRASE, (match, offset: number, source: string) => {
    if (!looksLikePersonName(match)) return match;
    const short = shortPersonName(match);
    // "Name." already has a sentence period: don't emit "N.."
    if (short.endsWith(".") && source[offset + match.length] === ".") return short.slice(0, -1);
    return short;
  });
}

/**
 * If the raw read window was cut mid-token, drop a trailing incomplete URL,
 * email, phone or markdown link *before* scrubbing. Otherwise earlier contact
 * URLs can shrink the text under 10k and a half-token at the old 12k mark
 * (`https://wa.m`, `pastor@missio.`, `082 123 45`) would survive the clip.
 */
function looksLikeContactPrefix(token: string): boolean {
  const t = token.trim();
  if (!t) return false;
  if (/^(https?:|\/\/|www\.|mailto:?|tel:?|sms:?)/i.test(t)) return true;
  if (t.includes("@")) return true;
  if (/!?\[/.test(t) && t.includes("](")) return true;
  if (/^(wa\.me|api\.whatsapp|facebook\.|instagram\.|linkedin\.|twitter\.|fb\.|x\.com)/i.test(t)) return true;
  const digits = t.replace(/\D/g, "");
  if (digits.length >= 3 && /^[+0]/.test(t)) return true;
  if (digits.length >= 6) return true;
  return false;
}

/** Drop a trailing cut markdown link, linearly (no large {0,N} bound on '['). */
function dropTrailingCutMarkdown(value: string): string {
  const close = value.lastIndexOf("](");
  if (close === -1) return value;
  // A complete link has a closing "); a cut one runs to the end of the window.
  if (value.slice(close + 2).includes(")")) return value;
  let open = close - 1;
  while (open >= 0 && value[open] !== "[" && value[open] !== "\n") open -= 1;
  if (open < 0 || value[open] !== "[") return value;
  if (open > 0 && value[open - 1] === "!") open -= 1;
  return value.slice(0, open);
}

function dropTrailingPartialToken(value: string, cutMidToken: boolean): string {
  let s = value;
  // Only when the source continues past the window without whitespace at the
  // boundary (the last word is actually partial). A complete word that ends
  // exactly at 12k, with a space after it, is kept. If the whole window is
  // one non-contact token (12k of "x" or "["), leave it.
  if (cutMidToken && s.length > 0 && !/\s/.test(s[s.length - 1]!)) {
    const lastWs = Math.max(s.lastIndexOf(" "), s.lastIndexOf("\t"), s.lastIndexOf("\n"));
    if (lastWs === -1) {
      if (looksLikeContactPrefix(s)) return "";
    } else {
      s = s.slice(0, lastWs);
    }
  }
  for (let i = 0; i < 3; i += 1) {
    const before = s;
    s = dropTrailingCutMarkdown(s);
    s = s.replace(/(?:https?:\/\/|\/\/|www\.)[^\s<>]*$/i, "");
    s = s.replace(/https?:\/{0,2}$/i, "");
    s = s.replace(/\b(?:mailto|tel|sms):[^\s<>]*$/i, "");
    s = s.replace(
      /\b(?:wa\.me|api\.whatsapp\.com|(?:(?:www|m|mobile)\.)?(?:facebook|instagram|linkedin|twitter)\.com|fb\.com|fb\.me|instagr\.am|lnkd\.in|x\.com|maps\.apple\.com|maps\.app\.goo\.gl|goo\.gl\/maps|maps\.google\.[a-z.]+|people\.planningcenteronline\.com|(?:[a-z.]+\.)?planningcenteronline\.com)[^\s<>]*$/i,
      "",
    );
    s = s.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]*$/i, "");
    const phone = s.match(/[\d+().\s-]+$/);
    if (phone) {
      const tail = phone[0]!;
      const digits = tail.replace(/\D/g, "");
      const trimmed = tail.trimStart();
      const likely = digits.length >= 6 || (digits.length >= 3 && /^[+0]/.test(trimmed));
      if (likely) s = s.slice(0, s.length - tail.length);
    }
    s = s.replace(/[\s.,;:!?]+$/, "");
    if (s === before) break;
  }
  return s;
}

/** Notes and descriptions: plain text only, no HTML, no emails or phones, names shortened. */
export function scrubFreeText(value: string | null | undefined): string | null {
  if (value == null) return null;
  const raw = String(value);
  const truncated = raw.length > SCRUB_FREE_TEXT_READ_CHARS;
  const windowed = truncated ? raw.slice(0, SCRUB_FREE_TEXT_READ_CHARS) : raw;
  const cutMidToken =
    truncated &&
    !/\s/.test(windowed[windowed.length - 1] ?? " ") &&
    !/\s/.test(raw[SCRUB_FREE_TEXT_READ_CHARS] ?? " ");
  const ready = truncated ? dropTrailingPartialToken(windowed, cutMidToken) : windowed;
  const plain = tidyAfterStrip(stripPhonesAndEmails(stripContactUrls(stripHtml(ready))));
  const scrubbed = tidyAfterStrip(scrubPersonNamesInText(plain)).trim();
  const clipped = scrubbed.length > SCRUB_FREE_TEXT_MAX_CHARS ? scrubbed.slice(0, SCRUB_FREE_TEXT_MAX_CHARS) : scrubbed;
  return clipped || null;
}

export function noteFromResource(row: Resource): RunSheetNote | null {
  const category = scrubFreeText(str(row.attributes?.category_name)) ?? "Note";
  const content = scrubFreeText(str(row.attributes?.content) ?? str(row.attributes?.body));
  if (!content) return null;
  return { category, content };
}

function includedById(included: readonly Resource[], type: string, id: string | null): Resource | null {
  if (!id) return null;
  return included.find((row) => row.type === type && String(row.id) === id) ?? null;
}

export function itemFromResource(row: Resource, included: readonly Resource[]): RunSheetItem | null {
  if (!row.id) return null;
  const attrs = row.attributes ?? {};
  const kind = normalizeItemKind(attrs.item_type);
  const title = scrubFreeText(str(attrs.title)) ?? (kind === "header" ? "Section" : "Item");
  const arrangement = includedById(included, "Arrangement", relId(row, "arrangement"));
  const songRow = includedById(included, "Song", relId(row, "song"));
  const noteIds = new Set(relIds(row, "item_notes"));
  const notes = included
    .filter((entry) => entry.type === "ItemNote" && entry.id && noteIds.has(String(entry.id)))
    .map(noteFromResource)
    .filter((note): note is RunSheetNote => note !== null);
  const song: RunSheetSong | null =
    kind === "song"
      ? {
          key: str(attrs.key_name),
          arrangementName: scrubFreeText(str(arrangement?.attributes?.name)),
          author: scrubFreeText(str(songRow?.attributes?.author) ?? str(songRow?.attributes?.authors)),
        }
      : null;
  return {
    id: String(row.id),
    kind,
    title,
    description: scrubFreeText(str(attrs.description) ?? str(attrs.html_details)),
    lengthSeconds: lengthSecondsOf(attrs.length),
    servicePosition: normalizeServicePosition(attrs.service_position),
    song,
    notes,
  };
}

export function firstServiceStartsAt(times: readonly PcoServiceTime[]): string | null {
  return times.find((time) => time.kind === "service")?.startsAt ?? times[0]?.startsAt ?? null;
}

export function serviceDateOf(times: readonly PcoServiceTime[], sortDate: string | null): string | null {
  const start = firstServiceStartsAt(times) ?? sortDate;
  return start ? civilDateInJohannesburg(start) : null;
}

function addDays(date: string, days: number): string {
  const match = SERVICE_DATE.exec(date);
  if (!match) return date;
  const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days);
  return new Date(utc).toISOString().slice(0, 10);
}

export function buildRunSheet(
  raw: { plan: Resource; planIncluded: readonly Resource[]; items: ListBody; notes: ListBody },
  fetchedAt: string
): RunSheet | null {
  const summary = planFromResource(raw.plan, raw.planIncluded);
  const serviceDate = serviceDateOf(summary.serviceTimes, summary.sortDate);
  if (!serviceDate) return null;
  const startsAt = firstServiceStartsAt(summary.serviceTimes);
  const updatedAt = str(raw.plan.attributes?.updated_at);
  const times = summary.serviceTimes.map((time) => ({ ...time, name: scrubFreeText(time.name) }));
  const planNotes = (raw.notes.data ?? []).map(noteFromResource).filter((note): note is RunSheetNote => note !== null);
  const rows = (raw.items.data ?? []).filter((row) => row.id);
  const items = rows
    .map((row, index) => {
      const item = itemFromResource(row, raw.items.included ?? []);
      const sequence = Number(row.attributes?.sequence ?? index);
      return item ? { item, sequence: Number.isFinite(sequence) ? sequence : index, index } : null;
    })
    .filter((row): row is { item: RunSheetItem; sequence: number; index: number } => row !== null)
    .sort((a, b) => a.sequence - b.sequence || a.index - b.index)
    .map((row) => row.item);
  return {
    plan: {
      pcoPlanId: summary.id,
      serviceDate,
      title: scrubFreeText(summary.title),
      seriesTitle: scrubFreeText(summary.seriesTitle),
      startsAt,
      updatedAt,
      notes: planNotes,
      times,
    },
    items,
    fetchedAt,
  };
}

// --- fetch + cache -----------------------------------------------------------

type Deps = Required<Pick<LoadSundayOptions, "fetchImpl" | "clock" | "limiter">>;

function depsOf(options: LoadSundayOptions, clock: Clock): Deps {
  return {
    fetchImpl: options.fetchImpl ?? fetch,
    clock,
    limiter: options.limiter ?? sharedLimiter,
  };
}

async function fetchNextPlan(serviceTypeId: string, auth: string, deps: Deps): Promise<ListBody> {
  const st = `${PCO_SERVICES}/service_types/${serviceTypeId}`;
  return pcoGet(`${st}/plans?filter=future&order=sort_date&per_page=1&include=plan_times`, auth, deps);
}

async function fetchPlansAroundDate(
  serviceTypeId: string,
  serviceDate: string,
  auth: string,
  deps: Deps
): Promise<ListBody> {
  const st = `${PCO_SERVICES}/service_types/${serviceTypeId}`;
  // A day of slack either side so a UTC sort_date just off midnight still lands in the window.
  const after = addDays(serviceDate, -1);
  const before = addDays(serviceDate, 2);
  return pcoGetAll(
    `${st}/plans?filter=after,before&after=${after}&before=${before}&order=sort_date&per_page=25&include=plan_times`,
    auth,
    deps
  );
}

async function fetchPlanItemsAndNotes(
  serviceTypeId: string,
  planId: string,
  auth: string,
  deps: Deps
): Promise<{ items: ListBody; notes: ListBody }> {
  const base = `${PCO_SERVICES}/service_types/${serviceTypeId}/plans/${planId}`;
  const [items, notes] = await Promise.all([
    pcoGetAll(`${base}/items?include=arrangement,item_notes,song&per_page=100`, auth, deps),
    pcoGetAll(`${base}/notes?per_page=100`, auth, deps),
  ]);
  return { items, notes };
}

const cache = new Map<string, { expires: number; result: RunSheetResult }>();
const inflight = new Map<string, Promise<RunSheetResult>>();

/** Test hook. */
export function resetPcoRunSheetCache(): void {
  cache.clear();
  inflight.clear();
}

function emptyResult(status: RunSheetStatus, serviceTypeId: string, fetchedAt: string | null = null): RunSheetResult {
  return { status, serviceTypeId, runSheet: null, fetchedAt };
}

async function readRunSheet(options: LoadRunSheetOptions = {}): Promise<RunSheetResult> {
  const serviceDate = options.serviceDate?.trim() || null;
  if (serviceDate && !isIsoDate(serviceDate)) return emptyResult("no_upcoming_plan", DEFAULT_PCO_SUNDAYS_CONFIG.serviceTypeId);

  const enabled = options.enabled ?? isPcoSundaysEnabled(options.env);
  if (!enabled) return emptyResult("disabled", (options.config ?? DEFAULT_PCO_SUNDAYS_CONFIG).serviceTypeId);

  const auth = pcoBasicAuth(options.env ?? process.env);
  if (!auth) {
    console.error("[missio-pco-run-sheet] PCO_SUNDAYS_ENABLED is on but PCO_APP_ID or PCO_SECRET is missing");
    return emptyResult("not_configured", (options.config ?? DEFAULT_PCO_SUNDAYS_CONFIG).serviceTypeId);
  }

  const config = options.config ?? (await loadPcoSundaysConfig(options.configDb));
  if (!config) return emptyResult("unavailable", DEFAULT_PCO_SUNDAYS_CONFIG.serviceTypeId);

  const clock = options.clock ?? realClock;
  const key = `run-sheet:${config.serviceTypeId}:${serviceDate ?? "next"}`;
  const hit = cache.get(key);
  if (hit && hit.expires > clock.now()) return structuredClone(hit.result);
  const pending = inflight.get(key);
  if (pending) return structuredClone(await pending);

  const run = (async () => {
    try {
      const deps = depsOf(options, clock);
      const plans = serviceDate
        ? await fetchPlansAroundDate(config.serviceTypeId, serviceDate, auth, deps)
        : await fetchNextPlan(config.serviceTypeId, auth, deps);
      const included = plans.included ?? [];
      const planRow = serviceDate
        ? (plans.data ?? []).find((row) => {
            if (!row.id) return false;
            const summary = planFromResource(row, included);
            return serviceDateOf(summary.serviceTimes, summary.sortDate) === serviceDate;
          })
        : (plans.data ?? []).find((row) => row.id);
      const fetchedAt = new Date(clock.now()).toISOString();
      if (!planRow?.id) {
        const result = emptyResult("no_upcoming_plan", config.serviceTypeId, fetchedAt);
        cache.set(key, { expires: clock.now() + PCO_SUNDAY_CACHE_TTL_MS, result });
        return result;
      }
      const { items, notes } = await fetchPlanItemsAndNotes(config.serviceTypeId, String(planRow.id), auth, deps);
      const runSheet = buildRunSheet({ plan: planRow, planIncluded: included, items, notes }, fetchedAt);
      const result: RunSheetResult = runSheet
        ? { status: "ok", serviceTypeId: config.serviceTypeId, runSheet, fetchedAt }
        : emptyResult("no_upcoming_plan", config.serviceTypeId, fetchedAt);
      cache.set(key, { expires: clock.now() + PCO_SUNDAY_CACHE_TTL_MS, result });
      return result;
    } catch (error) {
      if (!(error instanceof PcoServicesUnavailableError)) {
        console.error("[missio-pco-run-sheet] unexpected error", error instanceof Error ? error.name : "unknown");
      }
      const result = emptyResult("unavailable", config.serviceTypeId);
      cache.set(key, { expires: clock.now() + PCO_SUNDAY_FAILURE_TTL_MS, result });
      return result;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, run);
  return structuredClone(await run);
}

/**
 * Gated run-sheet read for /missio surfaces. Same role list as the Sundays
 * page: requireOrgRole(MISSIO_SLUG, MISSIO_SUNDAYS_ACCESS_ROLES). Signed-out
 * callers get 401; other roles get 403; no Planning Center request is made
 * until that passes (including when serviceDate is malformed). Flag off is
 * disabled; missing credentials are not_configured.
 */
export async function loadMissioSundayRunSheet(
  options: LoadRunSheetOptions = {}
): Promise<{ response: NextResponse } | { result: RunSheetResult }> {
  const access = await requireOrgRole(MISSIO_SLUG, MISSIO_SUNDAYS_ACCESS_ROLES);
  if ("response" in access) return { response: access.response };
  return { result: await readRunSheet(options) };
}
