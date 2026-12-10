// FFSA Hub — interest sign-up pages: input validation (pure, no I/O).
//
// parseFormDefinition mirrors comms_interest_form_is_valid() (migration 510)
// so staff get field errors instead of a database check failure.

import {
  DEFAULT_INTEREST_FORM_DEFINITION as DEF,
  INTEREST_LIMITS as L,
  INTEREST_QUESTION_TYPES,
  type InterestAnswers,
  type InterestAnswerValue,
  type InterestFieldErrors,
  type InterestFormDefinition,
  type InterestPageInput,
  type InterestQuestion,
  type InterestQuestionType,
  type InterestStandardField,
} from "./contracts";

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const QUESTION_ID_RE = /^[a-z][a-z0-9_]{0,39}$/;
const OPTION_VALUE_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const PHONE_RE = /^[+()0-9\s.-]{6,40}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/g;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

export function clean(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function textIn(v: unknown, min: number, max: number): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s.length >= min && s.length <= max ? s : null;
}

// ── Form definition ───────────────────────────────────────────

const FIELD_KEYS = ["first_name", "last_name", "email", "phone"] as const;
const WORDING_REQUIRED = [
  ["submit_label", L.submitLabelMax],
  ["consent_label", L.consentLabelMax],
  ["success_message", L.messageMax],
  ["closed_message", L.messageMax],
] as const;

/**
 * Normalise a form definition from the editor. Missing pieces fall back to
 * 510's default; unknown keys are dropped (510 rejects them); anything
 * invalid is reported under "formDefinition.*".
 */
export function parseFormDefinition(raw: unknown, errors: InterestFieldErrors): InterestFormDefinition {
  const out = structuredClone(DEF);
  if (raw === undefined || raw === null) return out;
  if (!isObj(raw)) {
    errors.formDefinition = "The form definition is not valid.";
    return out;
  }
  if (raw.version !== undefined && raw.version !== 1) errors["formDefinition.version"] = "Unsupported form version.";

  const fields = isObj(raw.fields) ? raw.fields : {};
  for (const k of FIELD_KEYS) {
    const f = fields[k];
    if (f === undefined) continue;
    const key = `formDefinition.fields.${k}`;
    if (!isObj(f) || typeof f.show !== "boolean" || typeof f.required !== "boolean") {
      errors[key] = "Each field needs show and required.";
      continue;
    }
    if (f.required && !f.show) {
      errors[key] = "A hidden field can't be required.";
      continue;
    }
    const field: InterestStandardField = { show: f.show, required: f.required };
    if (f.label !== undefined && f.label !== null && f.label !== "") {
      const label = textIn(f.label, 1, L.fieldLabelMax);
      if (!label) errors[`${key}.label`] = `Keep field labels to ${L.fieldLabelMax} characters.`;
      else field.label = label;
    }
    out.fields[k] = field;
  }
  const fl = out.fields;
  if (!(fl.first_name.show && fl.first_name.required)) {
    errors["formDefinition.fields.first_name"] = "First name must be shown and required.";
  }
  if (!((fl.email.show && fl.email.required) || (fl.phone.show && fl.phone.required))) {
    errors["formDefinition.fields.email"] = "Email or phone must be shown and required.";
  }

  const qRaw = raw.questions === undefined ? [] : raw.questions;
  out.questions = [];
  if (!Array.isArray(qRaw)) errors["formDefinition.questions"] = "Questions must be a list.";
  else if (qRaw.length > L.questionsMax) {
    errors["formDefinition.questions"] = `A page can ask at most ${L.questionsMax} questions.`;
  } else {
    const seen = new Set<string>();
    qRaw.forEach((q, i) => {
      const key = `formDefinition.questions.${i}`;
      if (!isObj(q)) return void (errors[key] = "This question is not valid.");
      const id = typeof q.id === "string" ? q.id : "";
      if (!QUESTION_ID_RE.test(id)) return void (errors[`${key}.id`] = "Question ids start with a letter and use a-z, 0-9 and _.");
      if (seen.has(id)) return void (errors[`${key}.id`] = `Two questions share the id "${id}".`);
      seen.add(id);
      if (!INTEREST_QUESTION_TYPES.includes(q.type as InterestQuestionType)) {
        return void (errors[`${key}.type`] = "Unknown question type.");
      }
      const type = q.type as InterestQuestionType;
      const label = textIn(q.label, 1, L.questionLabelMax);
      if (!label) return void (errors[`${key}.label`] = `Every question needs a label (up to ${L.questionLabelMax} characters).`);
      const question: InterestQuestion = { id, type, label, required: q.required === true };
      if (q.help !== undefined && q.help !== null && q.help !== "") {
        const help = textIn(q.help, 1, L.questionHelpMax);
        if (!help) return void (errors[`${key}.help`] = `Keep help text to ${L.questionHelpMax} characters.`);
        question.help = help;
      }
      if (type === "single_choice" || type === "multi_choice") {
        const opts = Array.isArray(q.options) ? q.options : [];
        const values = new Set<string>();
        const parsed = [];
        for (const o of opts) {
          const value = isObj(o) && typeof o.value === "string" ? o.value : "";
          const olabel = isObj(o) ? textIn(o.label, 1, L.optionLabelMax) : null;
          if (!OPTION_VALUE_RE.test(value) || values.has(value) || !olabel) {
            return void (errors[`${key}.options`] = "Each option needs a unique value (a-z, 0-9, - and _) and a label.");
          }
          values.add(value);
          parsed.push({ value, label: olabel });
        }
        if (parsed.length < L.optionsMin || parsed.length > L.optionsMax) {
          return void (errors[`${key}.options`] = `Give between ${L.optionsMin} and ${L.optionsMax} options.`);
        }
        question.options = parsed;
      }
      out.questions.push(question);
    });
  }

  const w = isObj(raw.wording) ? raw.wording : {};
  for (const [k, max] of WORDING_REQUIRED) {
    if (w[k] === undefined || w[k] === null || w[k] === "") continue;
    const v = textIn(w[k], 1, max);
    if (!v) errors[`formDefinition.wording.${k}`] = `Keep this to ${max} characters.`;
    else out.wording[k] = v;
  }
  if (w.consent_help !== undefined && w.consent_help !== null && w.consent_help !== "") {
    const v = textIn(w.consent_help, 1, L.messageMax);
    if (!v) errors["formDefinition.wording.consent_help"] = `Keep this to ${L.messageMax} characters.`;
    else out.wording.consent_help = v;
  }
  return out;
}

// ── Page input (admin) ────────────────────────────────────────

export type ParsedPageInput = Partial<{
  slug: string;
  title: string;
  blurb: string | null;
  coverImageUrl: string | null;
  labelId: string;
  labelName: string;
  opensAt: string | null;
  closesAt: string | null;
  formDefinition: InterestFormDefinition;
}>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isoOrNull(v: unknown, key: string, errors: InterestFieldErrors): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  if (typeof v !== "string" || Number.isNaN(Date.parse(v))) {
    errors[key] = "Enter a valid date and time.";
    return undefined;
  }
  return new Date(v).toISOString();
}

/** Mode "create": slug and title required. "update": only sent keys change. */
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
    if (slug.length < L.slugMin || slug.length > L.slugMax || !SLUG_RE.test(slug)) {
      errors.slug = `Use ${L.slugMin}–${L.slugMax} lower-case letters, numbers and single dashes.`;
    } else out.slug = slug;
  }
  if (b.title !== undefined || mode === "create") {
    const title = textIn(b.title, 1, L.titleMax);
    if (!title) errors.title = `Give the page a title (up to ${L.titleMax} characters).`;
    else out.title = title;
  }
  if (b.blurb !== undefined) {
    if (b.blurb === null || b.blurb === "") out.blurb = null;
    else if (typeof b.blurb !== "string" || b.blurb.trim().length > L.blurbMax) {
      errors.blurb = `Keep the intro to ${L.blurbMax} characters.`;
    } else out.blurb = b.blurb.trim() || null;
  }
  if (b.coverImageUrl !== undefined) {
    if (b.coverImageUrl === null || b.coverImageUrl === "") out.coverImageUrl = null;
    else if (
      typeof b.coverImageUrl !== "string" ||
      b.coverImageUrl.length > L.coverUrlMax ||
      !/^https:\/\/[^\s/?#]/.test(b.coverImageUrl) ||
      /[\s\u0000-\u001f\u007f]/.test(b.coverImageUrl)
    ) {
      errors.coverImageUrl = "The image link must be an https:// address.";
    } else out.coverImageUrl = b.coverImageUrl;
  }
  if (b.labelId !== undefined) {
    if (typeof b.labelId === "string" && UUID_RE.test(b.labelId)) out.labelId = b.labelId;
    else errors.labelId = "Pick a label.";
  }
  if (b.labelName !== undefined && b.labelName !== null && b.labelName !== "") {
    const n = textIn(b.labelName, 1, 80);
    if (!n) errors.labelName = "Keep the label name to 80 characters.";
    else out.labelName = n;
  }
  const opensAt = isoOrNull(b.opensAt, "opensAt", errors);
  if (opensAt !== undefined) out.opensAt = opensAt;
  const closesAt = isoOrNull(b.closesAt, "closesAt", errors);
  if (closesAt !== undefined) out.closesAt = closesAt;
  if (out.opensAt && out.closesAt && Date.parse(out.closesAt) <= Date.parse(out.opensAt)) {
    errors.closesAt = "The closing date must be after the opening date.";
  }
  if (b.formDefinition !== undefined || mode === "create") {
    out.formDefinition = parseFormDefinition(b.formDefinition, errors);
  }
  return Object.keys(errors).length ? { ok: false, fieldErrors: errors } : { ok: true, value: out };
}

// ── Public submission ─────────────────────────────────────────

export type ParsedSubmission = {
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  answers: InterestAnswers;
  keepUpdated: boolean;
  source: string | null;
};

/** 510's rule: trim, strip control characters, cap at 64, null when empty. */
export function cleanSourceTag(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(CONTROL_RE, "").trim().slice(0, L.srcMax).trim();
  return s || null;
}

function checkAnswer(q: InterestQuestion, v: unknown): { value: InterestAnswerValue | undefined } | { error: string } {
  const empty =
    v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);
  if (empty) return q.required ? { error: "This question needs an answer." } : { value: undefined };
  const optionValues = (q.options ?? []).map((o) => o.value);
  switch (q.type) {
    case "text":
    case "textarea": {
      if (typeof v !== "string") return { error: "Answer with text." };
      const s = v.trim();
      if (s.length > L.textAnswerMax) return { error: `Keep this to ${L.textAnswerMax} characters.` };
      return { value: s };
    }
    case "single_choice":
      if (typeof v !== "string" || !optionValues.includes(v)) return { error: "Pick one of the options." };
      return { value: v };
    case "multi_choice": {
      const arr = Array.isArray(v) ? v : [v];
      if (!arr.every((x) => typeof x === "string" && optionValues.includes(x))) return { error: "Pick from the options." };
      return { value: Array.from(new Set(arr as string[])) };
    }
    case "yes_no":
      if (typeof v !== "boolean") return { error: "Answer yes or no." };
      return { value: v };
    case "number": {
      const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.trim()) : NaN;
      if (!Number.isFinite(n)) return { error: "Enter a number." };
      return { value: n };
    }
    case "date":
      if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) {
        return { error: "Enter a date (YYYY-MM-DD)." };
      }
      return { value: v };
  }
}

function standardText(
  raw: unknown,
  field: InterestStandardField,
  max: number,
  key: string,
  missing: string,
  errors: InterestFieldErrors
): string {
  if (!field.show) return "";
  const s = clean(raw, max + 1).replace(/\s+/g, " ");
  if (s.length > max) errors[key] = `Keep this to ${max} characters.`;
  else if (!s && field.required) errors[key] = missing;
  return s.slice(0, max);
}

/**
 * Check a public submission against the page's form. Answers to questions
 * the page doesn't ask, and hidden fields, are dropped, never stored.
 */
export function parseSubmission(
  raw: Obj,
  form: InterestFormDefinition,
  srcFromQuery: string | null
): { ok: true; value: ParsedSubmission } | { ok: false; fieldErrors: InterestFieldErrors } {
  const errors: InterestFieldErrors = {};
  const f = form.fields;
  const firstName = standardText(raw.firstName, f.first_name, L.nameMax, "firstName", "Please enter your first name.", errors);
  const lastName = standardText(raw.lastName, f.last_name, L.nameMax, "lastName", "Please enter your last name.", errors);

  let email: string | null = null;
  if (f.email.show) {
    const e = clean(raw.email, L.emailMax + 1).toLowerCase();
    if (e) {
      if (e.length > L.emailMax || !EMAIL_RE.test(e)) errors.email = "Please enter a valid email address.";
      else email = e;
    } else if (f.email.required) errors.email = "Please enter your email address.";
  }
  let phone: string | null = null;
  if (f.phone.show) {
    const p = clean(raw.phone, L.phoneMax + 1);
    if (p) {
      if (!PHONE_RE.test(p) || p.replace(/\D/g, "").length < 6) errors.phone = "Please enter a valid phone number.";
      else phone = p;
    } else if (f.phone.required) errors.phone = "Please enter your phone number.";
  }
  if (!errors.email && !errors.phone && !email && !phone) errors.email = "Please enter your email address.";

  const answersRaw = isObj(raw.answers) ? raw.answers : {};
  const answers: InterestAnswers = {};
  for (const q of form.questions) {
    const r = checkAnswer(q, answersRaw[q.id]);
    if ("error" in r) errors[`answers.${q.id}`] = r.error;
    else if (r.value !== undefined) answers[q.id] = r.value;
  }
  if (raw.keepUpdated !== undefined && typeof raw.keepUpdated !== "boolean") errors.keepUpdated = "Invalid value.";

  if (Object.keys(errors).length) return { ok: false, fieldErrors: errors };
  return {
    ok: true,
    value: {
      firstName,
      lastName,
      email,
      phone,
      answers,
      keepUpdated: raw.keepUpdated === true,
      source: cleanSourceTag(srcFromQuery) ?? cleanSourceTag(raw.src),
    },
  };
}
