/**
 * Pure checks and helpers for interest sign-up pages, following the
 * form_definition rules in docs/contracts/comms-interest-pages.md §2 and the
 * API contract in src/lib/interest/contracts.ts. No I/O,
 * so the public form, the staff editor and the tests share one set of rules.
 * The database still validates everything; these catch mistakes early.
 */
import {
  INTEREST_LIMITS as L,
  STANDARD_FIELD_KEYS,
  DEFAULT_FIELD_LABELS,
  defaultFormDefinition,
  type AnswerValue,
  type InterestAnswers,
  type InterestFieldErrors,
  type InterestFormDefinition,
  type InterestPageInput,
  type InterestPageStatus,
  type InterestQuestion,
  type InterestSignup,
  type InterestSubmitRequest,
  type QuestionType,
  type StandardFieldKey,
} from "./types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const QUESTION_ID_RE = /^[a-z][a-z0-9_]{0,39}$/;
export const OPTION_VALUE_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/g;

export function isValidEmail(email: string): boolean {
  return EMAIL_RE.test(email.trim());
}

/** SA and international numbers: 9–15 digits once spaces and dashes go. */
export function isValidPhone(phone: string): boolean {
  return /^\+?\d{9,15}$/.test(phone.replace(/[\s()\-.]/g, ""));
}

/** "Send Night Durban 2026!" → "send-night-durban-2026". */
export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, L.slugMax)
    .replace(/-+$/g, "");
}

export function isValidSlug(slug: string): boolean {
  return slug.length >= L.slugMin && slug.length <= L.slugMax && SLUG_RE.test(slug);
}

/** ?src= as the contract stores it: trimmed, no control characters, ≤ 64, null when empty. */
export function normalizeSource(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = raw.replace(CONTROL_RE, "").trim().slice(0, L.sourceMax).trim();
  return s || null;
}

/** A tag staff type for a share link: lowercase words joined by dashes. */
export function cleanTagInput(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40);
}

export function interestPageUrl(origin: string, slug: string, src?: string | null): string {
  const base = `${origin.replace(/\/+$/, "")}/interest/${encodeURIComponent(slug)}`;
  const tag = normalizeSource((src ?? "").replace(/-+$/, ""));
  return tag ? `${base}?src=${encodeURIComponent(tag)}` : base;
}

/**
 * Same rule as the server's pageState (contract §3). The list uses the API's
 * own `state`; this is for screens that only have the page (detail, editor).
 */
export function interestPageStatus(
  p: { isClosed?: boolean; opensAt: string | null; closesAt: string | null },
  now: Date = new Date()
): InterestPageStatus {
  if (p.isClosed) return "closed";
  const t = now.getTime();
  if (p.closesAt && Date.parse(p.closesAt) <= t) return "closed";
  if (p.opensAt && Date.parse(p.opensAt) > t) return "not_open_yet";
  return "open";
}

export function fieldLabel(def: InterestFormDefinition, key: StandardFieldKey): string {
  return def.fields[key].label?.trim() || DEFAULT_FIELD_LABELS[key];
}

// ── Public form ──────────────────────────────────────────────────────
/** What the inputs hold before sending. yes_no is "yes" | "no" | "". */
export type AnswerDraft = string | string[];
export type PublicFormValues = {
  fields: Record<StandardFieldKey, string>;
  answers: Record<string, AnswerDraft>;
  keepUpdated: boolean;
};

export function emptyPublicValues(): PublicFormValues {
  return { fields: { first_name: "", last_name: "", email: "", phone: "" }, answers: {}, keepUpdated: false };
}

function isBlank(v: AnswerDraft | undefined): boolean {
  return v === undefined || (Array.isArray(v) ? v.length === 0 : v.trim() === "");
}

export function validatePublicSignup(def: InterestFormDefinition, v: PublicFormValues): InterestFieldErrors {
  const e: InterestFieldErrors = {};
  for (const key of STANDARD_FIELD_KEYS) {
    const f = def.fields[key];
    if (!f.show) continue;
    const val = v.fields[key].trim();
    if (!val) {
      if (f.required) e[key] = key === "email" ? "Please add your email address." : key === "phone" ? "Please add your phone number." : `Please add your ${fieldLabel(def, key).toLowerCase()}.`;
      continue;
    }
    if (val.length > (key === "email" ? L.emailMax : key === "phone" ? L.phoneMax : L.nameMax)) e[key] = "That's a bit long. Please shorten it.";
    else if (key === "email" && !isValidEmail(val)) e[key] = "Please check your email address. It should look like name@example.com.";
    else if (key === "phone" && !isValidPhone(val)) e[key] = f.required ? "Please check your phone number." : "Please check your phone number, or leave it empty.";
  }
  for (const q of def.questions) {
    const key = `q:${q.id}` as const;
    const a = v.answers[q.id];
    if (isBlank(a)) {
      if (q.required) e[key] = q.type === "single_choice" || q.type === "multi_choice" || q.type === "yes_no" ? "Please choose an answer." : "Please answer this question.";
      continue;
    }
    const err = answerError(q, a!);
    if (err) e[key] = err;
  }
  return e;
}

function answerError(q: InterestQuestion, a: AnswerDraft): string | null {
  const values = new Set((q.options ?? []).map((o) => o.value));
  switch (q.type) {
    case "text":
    case "textarea":
      return typeof a === "string" && a.trim().length > L.textAnswerMax ? "That answer is a bit long. Please shorten it." : null;
    case "single_choice":
      return typeof a === "string" && values.has(a) ? null : "Please pick one of the options.";
    case "multi_choice":
      return Array.isArray(a) && a.every((x) => values.has(x)) ? null : "Please pick from the options.";
    case "yes_no":
      return a === "yes" || a === "no" ? null : "Please pick yes or no.";
    case "number":
      return typeof a === "string" && Number.isFinite(Number(a.trim().replace(",", "."))) ? null : "Please enter a number.";
    case "date":
      return typeof a === "string" && /^\d{4}-\d{2}-\d{2}$/.test(a) && Number.isFinite(Date.parse(a)) ? null : "Please pick a date.";
  }
}

/** Typed answer value for the server (contract §2 shapes). */
function toAnswerValue(type: QuestionType, a: AnswerDraft): AnswerValue {
  if (type === "multi_choice") return Array.isArray(a) ? a : [a];
  const s = Array.isArray(a) ? a.join(",") : a.trim();
  if (type === "yes_no") return s === "yes";
  if (type === "number") return Number(s.replace(",", "."));
  return s;
}

/** The contract's InterestSubmitRequest. Hidden fields are sent as null. */
export function toSignupInput(def: InterestFormDefinition, v: PublicFormValues, src: string | null, honeypot = ""): InterestSubmitRequest {
  const answers: InterestAnswers = {};
  for (const q of def.questions) {
    const a = v.answers[q.id];
    if (!isBlank(a)) answers[q.id] = toAnswerValue(q.type, a!);
  }
  const val = (k: StandardFieldKey) => (def.fields[k].show ? v.fields[k].trim() || null : null);
  return {
    firstName: v.fields.first_name.trim(),
    lastName: val("last_name"),
    email: val("email")?.toLowerCase() ?? null,
    phone: val("phone"),
    answers,
    keepUpdated: v.keepUpdated === true,
    src: normalizeSource(src),
    website: honeypot,
  };
}

// ── Staff editor ─────────────────────────────────────────────────────
export function hasOptions(t: QuestionType): boolean {
  return t === "single_choice" || t === "multi_choice";
}

/** Smallest free "q<n>" id. Valid under QUESTION_ID_RE and stable from the start. */
export function nextQuestionId(existing: Iterable<string>): string {
  const used = new Set(existing);
  let n = 1;
  while (used.has(`q${n}`)) n += 1;
  return `q${n}`;
}

export function nextOptionValue(existing: Iterable<string>): string {
  const used = new Set(existing);
  let n = 1;
  while (used.has(`opt${n}`)) n += 1;
  return `opt${n}`;
}

export function newQuestion(existingIds: Iterable<string>, type: QuestionType = "text"): InterestQuestion {
  const q: InterestQuestion = { id: nextQuestionId(existingIds), type, label: "", required: false };
  if (hasOptions(type)) q.options = [{ value: "opt1", label: "" }, { value: "opt2", label: "" }];
  return q;
}

export function moveQuestion<T>(qs: T[], index: number, dir: -1 | 1): T[] {
  const to = index + dir;
  if (index < 0 || index >= qs.length || to < 0 || to >= qs.length) return qs;
  const next = qs.slice();
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

export function questionError(q: InterestQuestion): string | null {
  const label = q.label.trim();
  if (!label) return "Write the question, or remove it.";
  if (label.length > L.questionLabelMax) return `Keep the question under ${L.questionLabelMax} characters.`;
  if ((q.help ?? "").length > L.helpMax) return `Keep the help text under ${L.helpMax} characters.`;
  if (!QUESTION_ID_RE.test(q.id)) return "This question has a broken id. Remove it and add it again.";
  if (hasOptions(q.type)) {
    const opts = (q.options ?? []).filter((o) => o.label.trim());
    if (opts.length < L.optionsMin) return "Add at least 2 options.";
    if (opts.length > L.optionsMax) return `Use up to ${L.optionsMax} options.`;
    const labels = opts.map((o) => o.label.trim().toLowerCase());
    if (new Set(labels).size !== labels.length) return "Each option needs to be different.";
    if (opts.some((o) => o.label.trim().length > L.optionLabelMax)) return `Keep each option under ${L.optionLabelMax} characters.`;
  }
  return null;
}

export type DefinitionErrors = {
  fields?: string;
  fieldLabels?: Partial<Record<StandardFieldKey, string>>;
  questions?: Record<string, string>;
  questionsAll?: string;
  wording?: Partial<Record<keyof InterestFormDefinition["wording"], string>>;
};

/** Contract §2 rules for fields, questions and wording. */
export function validateDefinition(def: InterestFormDefinition): DefinitionErrors {
  const e: DefinitionErrors = {};
  const f = def.fields;
  if (!f.first_name.show || !f.first_name.required) e.fields = "First name must be shown and required.";
  else if (!(f.email.show && f.email.required) && !(f.phone.show && f.phone.required)) {
    e.fields = "Ask for email or phone (shown and required), so we can match or create the contact.";
  } else if (STANDARD_FIELD_KEYS.some((k) => f[k].required && !f[k].show)) e.fields = "A hidden field can't be required.";
  const fl: DefinitionErrors["fieldLabels"] = {};
  for (const k of STANDARD_FIELD_KEYS) {
    const l = f[k].label;
    if (l !== undefined && l.trim().length > L.fieldLabelMax) fl[k] = `Keep this under ${L.fieldLabelMax} characters.`;
  }
  if (Object.keys(fl).length) e.fieldLabels = fl;

  const qe: Record<string, string> = {};
  const ids = new Set<string>();
  for (const q of def.questions) {
    const err = ids.has(q.id) ? "Two questions share an id. Remove one and add it again." : questionError(q);
    ids.add(q.id);
    if (err) qe[q.id] = err;
  }
  if (Object.keys(qe).length) e.questions = qe;
  if (def.questions.length > L.questionsMax) e.questionsAll = `You can add up to ${L.questionsMax} questions.`;

  const w = def.wording;
  const we: NonNullable<DefinitionErrors["wording"]> = {};
  const need = (k: keyof typeof w, max: number, what: string) => {
    const v = (w[k] ?? "").trim();
    if (!v) we[k] = `Add the ${what}.`;
    else if (v.length > max) we[k] = `Keep this under ${max} characters.`;
  };
  need("submit_label", L.submitLabelMax, "button text");
  need("consent_label", L.consentLabelMax, "tick-box wording");
  need("success_message", L.messageMax, "thank-you message");
  need("closed_message", L.messageMax, "closed message");
  if ((w.consent_help ?? "").trim().length > L.consentHelpMax) we.consent_help = `Keep this under ${L.consentHelpMax} characters.`;
  if (Object.keys(we).length) e.wording = we;
  return e;
}

/**
 * What the staff editor holds. Becomes the contract's InterestPageInput via
 * toPageInput: an existing label goes as labelId, a new one as labelName
 * (the server finds or creates it).
 */
export type PageDraft = {
  slug: string;
  title: string;
  blurb: string;
  coverImageUrl: string | null;
  labelId: string;
  labelName: string;
  opensAt: string | null;
  closesAt: string | null;
  formDefinition: InterestFormDefinition;
};

export type PageDraftErrors = Partial<Record<"label" | "title" | "slug" | "blurb" | "closesAt" | "coverImageUrl", string>> & { definition?: DefinitionErrors };

export function validatePageDraft(d: PageDraft, now: Date = new Date(), opts: { isNew?: boolean } = {}): PageDraftErrors {
  const e: PageDraftErrors = {};
  if (!d.labelId && !d.labelName.trim()) e.label = "Pick or create a label first.";
  const title = d.title.trim();
  if (!title) e.title = "Add a title.";
  else if (title.length > L.titleMax) e.title = `Keep the title under ${L.titleMax} characters.`;
  if (!isValidSlug(d.slug)) e.slug = `Use ${L.slugMin}–${L.slugMax} lowercase letters, numbers and single dashes.`;
  if (d.blurb.length > L.blurbMax) e.blurb = `Keep the blurb under ${L.blurbMax} characters.`;
  if (d.coverImageUrl && (!/^https:\/\//i.test(d.coverImageUrl) || d.coverImageUrl.length > L.coverUrlMax)) e.coverImageUrl = "The cover must be an https image link.";
  if (d.closesAt) {
    const t = Date.parse(d.closesAt);
    if (!Number.isFinite(t)) e.closesAt = "Pick a valid date and time.";
    else if (opts.isNew && t <= now.getTime()) e.closesAt = "Pick a close date in the future, or leave it empty.";
    else if (d.opensAt && t <= Date.parse(d.opensAt)) e.closesAt = "The close date must be after the open date.";
  }
  const de = validateDefinition(d.formDefinition);
  if (Object.keys(de).length) e.definition = de;
  return e;
}

/** Draft → InterestPageInput (trimmed, definition cleaned to the contract's keys). */
export function toPageInput(d: PageDraft, opts: { includeLabel: boolean }): InterestPageInput {
  const input: InterestPageInput = {
    slug: d.slug,
    title: d.title.trim(),
    blurb: d.blurb.trim() || null,
    coverImageUrl: d.coverImageUrl || null,
    opensAt: d.opensAt,
    closesAt: d.closesAt,
    formDefinition: cleanDefinition(d.formDefinition),
  };
  if (opts.includeLabel) {
    if (d.labelId) input.labelId = d.labelId;
    else input.labelName = d.labelName.trim();
  }
  return input;
}

/** Page (from the API) → editor draft. */
export function pageToDraft(p: { slug: string; title: string; blurb: string | null; coverImageUrl: string | null; labelId: string; labelName: string | null; opensAt: string | null; closesAt: string | null; formDefinition: InterestFormDefinition }): PageDraft {
  return {
    slug: p.slug,
    title: p.title,
    blurb: p.blurb ?? "",
    coverImageUrl: p.coverImageUrl,
    labelId: p.labelId,
    labelName: p.labelName ?? "",
    opensAt: p.opensAt,
    closesAt: p.closesAt,
    formDefinition: readDefinition(p.formDefinition, defaultFormDefinition()),
  };
}

export function hasDraftErrors(e: PageDraftErrors): boolean {
  return Object.keys(e).length > 0;
}

/**
 * Trim the definition for saving: empty optional strings dropped, options
 * only kept for choice questions (with values filled in), and nothing outside
 * the contract's keys (the database rejects unknown keys).
 */
export function cleanDefinition(def: InterestFormDefinition): InterestFormDefinition {
  const fields = Object.fromEntries(
    STANDARD_FIELD_KEYS.map((k) => {
      const f = def.fields[k];
      const label = f.label?.trim();
      return [k, { show: f.show, required: f.show && f.required, ...(label ? { label } : {}) }];
    })
  ) as InterestFormDefinition["fields"];
  const questions = def.questions.map((q) => {
    const out: InterestQuestion = { id: q.id, type: q.type, label: q.label.trim(), required: q.required };
    const help = q.help?.trim();
    if (help) out.help = help;
    if (hasOptions(q.type)) {
      const used: string[] = [];
      out.options = (q.options ?? [])
        .filter((o) => o.label.trim())
        .map((o) => {
          const value = OPTION_VALUE_RE.test(o.value) && !used.includes(o.value) ? o.value : nextOptionValue(used);
          used.push(value);
          return { value, label: o.label.trim() };
        });
    }
    return out;
  });
  const w = def.wording;
  const help = w.consent_help?.trim();
  return {
    version: 1,
    fields,
    questions,
    wording: {
      submit_label: w.submit_label.trim(),
      consent_label: w.consent_label.trim(),
      ...(help ? { consent_help: help } : {}),
      success_message: w.success_message.trim(),
      closed_message: w.closed_message.trim(),
    },
  };
}

/** Read a stored definition defensively: anything missing falls back to the minimal form. */
export function readDefinition(raw: unknown, fallback: InterestFormDefinition): InterestFormDefinition {
  if (!raw || typeof raw !== "object") return fallback;
  const r = raw as Partial<InterestFormDefinition>;
  const fields = { ...fallback.fields };
  for (const k of STANDARD_FIELD_KEYS) {
    const f = r.fields?.[k];
    if (f && typeof f.show === "boolean" && typeof f.required === "boolean") fields[k] = f;
  }
  return {
    version: 1,
    fields,
    questions: Array.isArray(r.questions) ? r.questions.filter((q) => q && typeof q.id === "string" && typeof q.label === "string") : [],
    wording: { ...fallback.wording, ...(r.wording ?? {}) },
  };
}

// ── Display ──────────────────────────────────────────────────────────
export function formatAnswer(q: InterestQuestion, v: AnswerValue | null | undefined): string {
  if (v === undefined || v === null || v === "") return "";
  const label = (x: string) => q.options?.find((o) => o.value === x)?.label ?? x;
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (Array.isArray(v)) return v.map(label).join("; ");
  if (typeof v === "number") return String(v);
  if (q.type === "single_choice") return label(v);
  if (q.type === "date") return formatSast(`${v}T12:00:00+02:00`, false);
  return v;
}

export function contactName(s: Pick<InterestSignup, "firstName" | "lastName" | "email" | "phone">): string {
  const n = [s.firstName, s.lastName].filter(Boolean).join(" ").trim();
  return n || s.email || s.phone || "No name";
}

// SAST is always UTC+2 (no daylight saving).
const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;

export function sastLocalToIso(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  return new Date(Date.UTC(y, mo - 1, d, h, mi) - SAST_OFFSET_MS).toISOString();
}

export function isoToSastLocal(iso: string | null): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t + SAST_OFFSET_MS).toISOString().slice(0, 16) : "";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "3 Dec 2026, 10:00 SAST" (or "3 Dec 2026"). Same output on every runtime. */
export function formatSast(iso: string | null, withTime = true): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t + SAST_OFFSET_MS);
  const date = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  if (!withTime) return date;
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${date}, ${hh}:${mm} SAST`;
}
