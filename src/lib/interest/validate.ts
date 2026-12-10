// FFSA Hub — interest sign-up pages: input validation (pure, no I/O).
//
// Two jobs: check a staff member's page definition (admin create / edit) and
// check a public submission against that page's form definition.

import {
  DEFAULT_INTEREST_FORM_DEFINITION,
  INTEREST_LIMITS as L,
  INTEREST_QUESTION_TYPES,
  type InterestAnswers,
  type InterestAnswerValue,
  type InterestFieldErrors,
  type InterestFormDefinition,
  type InterestPageInput,
  type InterestQuestion,
  type InterestQuestionType,
} from "./contracts";

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const QUESTION_ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const SRC_RE = /^[A-Za-z0-9._~-]+$/;
const PHONE_RE = /^[+()0-9\s.-]{6,40}$/;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

export function clean(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function optText(v: unknown, max: number): string | null {
  if (v === undefined || v === null) return null;
  const s = clean(v, max);
  return s || null;
}

function strictText(
  v: unknown,
  max: number,
  key: string,
  errors: InterestFieldErrors,
  label: string
): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") {
    errors[key] = `${label} must be text.`;
    return undefined;
  }
  const s = v.trim();
  if (s.length > max) {
    errors[key] = `${label} must be ${max} characters or fewer.`;
    return undefined;
  }
  return s || null;
}

function isoOrNull(v: unknown, key: string, errors: InterestFieldErrors): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  if (typeof v !== "string" || Number.isNaN(Date.parse(v))) {
    errors[key] = "Enter a valid date and time.";
    return undefined;
  }
  return new Date(v).toISOString();
}

function httpsUrlOrNull(v: unknown, key: string, errors: InterestFieldErrors): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  if (typeof v !== "string" || v.length > 2000) {
    errors[key] = "Enter a valid image link.";
    return undefined;
  }
  // Uploaded images are stored as https URLs (or a site-relative path).
  if (v.startsWith("/") && !v.startsWith("//")) return v;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:") throw new Error("not https");
    return u.toString();
  } catch {
    errors[key] = "The image link must start with https://.";
    return undefined;
  }
}

// ── Form definition ───────────────────────────────────────────

/**
 * Normalise a form definition from the editor. Unknown keys are dropped;
 * anything that can't be made valid is reported in `errors` under
 * "formDefinition.*".
 */
export function parseFormDefinition(
  raw: unknown,
  errors: InterestFieldErrors
): InterestFormDefinition {
  const base = DEFAULT_INTEREST_FORM_DEFINITION;
  if (raw === undefined || raw === null) return structuredClone(base);
  if (!isObj(raw)) {
    errors.formDefinition = "The form definition is not valid.";
    return structuredClone(base);
  }
  const fieldsRaw = isObj(raw.fields) ? raw.fields : {};
  const label = (o: unknown) => (isObj(o) ? optText(o.label, L.questionLabelMax) : null);
  const phoneRaw = isObj(fieldsRaw.phone) ? fieldsRaw.phone : {};
  const phoneEnabled = phoneRaw.enabled === undefined ? true : phoneRaw.enabled === true;

  const questions: InterestQuestion[] = [];
  const qRaw = raw.questions === undefined ? [] : raw.questions;
  if (!Array.isArray(qRaw)) {
    errors["formDefinition.questions"] = "Questions must be a list.";
  } else if (qRaw.length > L.questionsMax) {
    errors["formDefinition.questions"] = `A page can ask at most ${L.questionsMax} questions.`;
  } else {
    const seen = new Set<string>();
    qRaw.forEach((q, i) => {
      const key = `formDefinition.questions.${i}`;
      if (!isObj(q)) {
        errors[key] = "This question is not valid.";
        return;
      }
      const id = clean(q.id, 40);
      if (!QUESTION_ID_RE.test(id)) {
        errors[`${key}.id`] = "Question ids use lower-case letters, numbers, - and _.";
        return;
      }
      if (seen.has(id)) {
        errors[`${key}.id`] = `Two questions share the id "${id}".`;
        return;
      }
      seen.add(id);
      if (!INTEREST_QUESTION_TYPES.includes(q.type as InterestQuestionType)) {
        errors[`${key}.type`] = "Unknown question type.";
        return;
      }
      const type = q.type as InterestQuestionType;
      const qLabel = clean(q.label, L.questionLabelMax);
      if (!qLabel) {
        errors[`${key}.label`] = "Every question needs a label.";
        return;
      }
      const out: InterestQuestion = {
        id,
        type,
        label: qLabel,
        help: optText(q.help, L.wordingMax),
        required: q.required === true,
      };
      if (type === "single_choice" || type === "multi_choice") {
        const opts = Array.isArray(q.options)
          ? Array.from(new Set(q.options.map((o) => clean(o, L.optionMax)).filter(Boolean)))
          : [];
        if (opts.length === 0 || opts.length > L.optionsMax) {
          errors[`${key}.options`] = `Give between 1 and ${L.optionsMax} options.`;
          return;
        }
        out.options = opts;
      }
      if (type === "short_text" || type === "long_text") {
        const cap = type === "short_text" ? L.shortTextMax : L.longTextMax;
        const n = typeof q.maxLength === "number" ? Math.floor(q.maxLength) : null;
        out.maxLength = n && n > 0 ? Math.min(n, cap) : cap;
      }
      questions.push(out);
    });
  }

  const kmu = isObj(raw.keepMeUpdated) ? raw.keepMeUpdated : {};
  const w = isObj(raw.wording) ? raw.wording : {};
  return {
    version: 1,
    fields: {
      name: { label: label(fieldsRaw.name) },
      email: { label: label(fieldsRaw.email) },
      phone: {
        enabled: phoneEnabled,
        required: phoneEnabled && phoneRaw.required === true,
        label: label(phoneRaw),
      },
    },
    questions,
    keepMeUpdated: {
      enabled: kmu.enabled === undefined ? true : kmu.enabled === true,
      label: optText(kmu.label, L.wordingMax),
    },
    wording: {
      intro: optText(w.intro, L.wordingMax),
      submitLabel: optText(w.submitLabel, L.questionLabelMax),
      successMessage: optText(w.successMessage, L.wordingMax),
      alreadySignedUpMessage: optText(w.alreadySignedUpMessage, L.wordingMax),
      closedMessage: optText(w.closedMessage, L.wordingMax),
    },
  };
}

// ── Page input (admin) ────────────────────────────────────────

export type ParsedPageInput = Partial<{
  slug: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  labelId: string | null;
  labelName: string | null;
  opensAt: string | null;
  closesAt: string | null;
  status: "draft" | "open";
  formDefinition: InterestFormDefinition;
}>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Validate a create (mode "create": slug + title required) or an edit
 * (mode "update": every key optional, only sent keys change).
 */
export function parsePageInput(
  raw: unknown,
  mode: "create" | "update"
): { ok: true; value: ParsedPageInput } | { ok: false; fieldErrors: InterestFieldErrors } {
  const errors: InterestFieldErrors = {};
  if (!isObj(raw)) return { ok: false, fieldErrors: { _: "Invalid request." } };
  const b = raw as Partial<Record<keyof InterestPageInput, unknown>>;
  const out: ParsedPageInput = {};

  if (b.slug !== undefined || mode === "create") {
    const slug = typeof b.slug === "string" ? b.slug.trim().toLowerCase() : "";
    if (!slug || slug.length > L.slugMax || !SLUG_RE.test(slug)) {
      errors.slug = "Use lower-case letters, numbers and dashes for the link.";
    } else out.slug = slug;
  }
  if (b.title !== undefined || mode === "create") {
    const title = clean(b.title, L.titleMax + 1);
    if (!title) errors.title = "Give the page a title.";
    else if (title.length > L.titleMax) errors.title = `Keep the title to ${L.titleMax} characters.`;
    else out.title = title;
  }
  const description = strictText(b.description, L.descriptionMax, "description", errors, "The description");
  if (description !== undefined) out.description = description;
  const imageUrl = httpsUrlOrNull(b.imageUrl, "imageUrl", errors);
  if (imageUrl !== undefined) out.imageUrl = imageUrl;

  if (b.labelId !== undefined) {
    if (b.labelId === null || b.labelId === "") out.labelId = null;
    else if (typeof b.labelId === "string" && UUID_RE.test(b.labelId)) out.labelId = b.labelId;
    else errors.labelId = "Pick a label.";
  }
  const labelName = strictText(b.labelName, 80, "labelName", errors, "The label name");
  if (labelName !== undefined) out.labelName = labelName;

  const opensAt = isoOrNull(b.opensAt, "opensAt", errors);
  if (opensAt !== undefined) out.opensAt = opensAt;
  const closesAt = isoOrNull(b.closesAt, "closesAt", errors);
  if (closesAt !== undefined) out.closesAt = closesAt;
  if (out.opensAt && out.closesAt && Date.parse(out.closesAt) <= Date.parse(out.opensAt)) {
    errors.closesAt = "The closing date must be after the opening date.";
  }

  if (b.status !== undefined) {
    if (b.status === "draft" || b.status === "open") out.status = b.status;
    else errors.status = 'Status must be "draft" or "open". Use close / reopen to close a page.';
  } else if (mode === "create") out.status = "open";

  if (b.formDefinition !== undefined || mode === "create") {
    out.formDefinition = parseFormDefinition(b.formDefinition, errors);
  }

  return Object.keys(errors).length ? { ok: false, fieldErrors: errors } : { ok: true, value: out };
}

// ── Public submission ─────────────────────────────────────────

export type ParsedSubmission = {
  name: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  answers: InterestAnswers;
  keepMeUpdated: boolean;
  sourceTag: string | null;
};

/** "Thandi van der Merwe" → first "Thandi", last "van der Merwe". */
export function splitName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/);
  return { firstName: parts[0] ?? "", lastName: parts.slice(1).join(" ") };
}

/** A ?src= tag: short, URL-safe, or dropped (never rejects the sign-up). */
export function cleanSourceTag(v: unknown): string | null {
  const s = clean(v, L.srcMax);
  return s && SRC_RE.test(s) ? s : null;
}

function checkAnswer(q: InterestQuestion, v: unknown): { value: InterestAnswerValue } | { error: string } {
  const empty =
    v === undefined ||
    v === null ||
    (typeof v === "string" && v.trim() === "") ||
    (Array.isArray(v) && v.length === 0) ||
    (q.type === "checkbox" && v === false);
  if (empty) {
    if (q.required) return { error: "This question needs an answer." };
    return { value: q.type === "checkbox" ? false : q.type === "multi_choice" ? [] : null };
  }
  switch (q.type) {
    case "short_text":
    case "long_text": {
      if (typeof v !== "string") return { error: "Answer with text." };
      const s = v.trim();
      const cap = q.maxLength ?? (q.type === "short_text" ? L.shortTextMax : L.longTextMax);
      if (s.length > cap) return { error: `Keep this to ${cap} characters.` };
      return { value: s };
    }
    case "single_choice":
      if (typeof v !== "string" || !q.options?.includes(v)) return { error: "Pick one of the options." };
      return { value: v };
    case "multi_choice": {
      const arr = Array.isArray(v) ? v : [v];
      if (!arr.every((x) => typeof x === "string" && q.options?.includes(x))) {
        return { error: "Pick from the options." };
      }
      return { value: Array.from(new Set(arr as string[])) };
    }
    case "checkbox":
      if (v !== true) return { error: "Tick the box or leave it empty." };
      return { value: true };
    case "number": {
      const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.trim()) : NaN;
      if (!Number.isFinite(n)) return { error: "Enter a number." };
      return { value: n };
    }
    case "date": {
      if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) {
        return { error: "Enter a date (YYYY-MM-DD)." };
      }
      return { value: v };
    }
  }
}

/**
 * Check a public submission against the page's form. Answers to questions
 * the page doesn't ask are dropped, never stored.
 */
export function parseSubmission(
  raw: Obj,
  form: InterestFormDefinition,
  srcFromQuery: string | null
): { ok: true; value: ParsedSubmission } | { ok: false; fieldErrors: InterestFieldErrors } {
  const errors: InterestFieldErrors = {};
  const name = clean(raw.name, L.nameMax).replace(/\s+/g, " ");
  if (!name) errors.name = "Please enter your name.";
  const email = clean(raw.email, L.emailMax + 1).toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > L.emailMax) errors.email = "Please enter a valid email address.";

  let phone: string | null = null;
  if (form.fields.phone.enabled) {
    const p = clean(raw.phone, L.phoneMax + 1);
    if (p) {
      if (!PHONE_RE.test(p) || p.replace(/\D/g, "").length < 6) errors.phone = "Please enter a valid phone number.";
      else phone = p;
    } else if (form.fields.phone.required) errors.phone = "Please enter your phone number.";
  }

  const answersRaw = isObj(raw.answers) ? raw.answers : {};
  const answers: InterestAnswers = {};
  for (const q of form.questions) {
    const r = checkAnswer(q, answersRaw[q.id]);
    if ("error" in r) errors[`answers.${q.id}`] = r.error;
    else answers[q.id] = r.value;
  }

  if (raw.keepMeUpdated !== undefined && typeof raw.keepMeUpdated !== "boolean") {
    errors.keepMeUpdated = "Invalid value.";
  }
  // A hidden tick can't be ticked.
  const keepMeUpdated = form.keepMeUpdated.enabled && raw.keepMeUpdated === true;

  if (Object.keys(errors).length) return { ok: false, fieldErrors: errors };
  const { firstName, lastName } = splitName(name);
  return {
    ok: true,
    value: {
      name,
      firstName,
      lastName,
      email,
      phone,
      answers,
      keepMeUpdated,
      sourceTag: cleanSourceTag(srcFromQuery) ?? cleanSourceTag(raw.src),
    },
  };
}
