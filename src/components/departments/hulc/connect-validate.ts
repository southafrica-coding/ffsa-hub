/**
 * Client-side checks for the connect card and the host's add-guest form, and the builders
 * that turn a valid draft into the contract's request bodies. Checks return error codes
 * (see errors.ts), never sentences. The server checks again.
 */
import {
  HULC_GUARDIAN_RELATIONSHIPS,
  type HulcAddGuestBody,
  type HulcConnectAdultBody,
  type HulcConnectBody,
  type HulcConnectMinorBody,
  type HulcGuardianRelationship,
  type HulcResponse,
} from "@/lib/hulc/contract";
import { normalizePhoneE164 } from "@/lib/phone";
import type { HulcUiCode } from "./errors";

/** Contract limits. */
export const NAME_MAX = 80;
/**
 * Confirm / attach reason: Data's 22023 refuses a blank or over-500 reason (no constant in the
 * contract, so it lives here once). Checked on the phone first; the server's 400 is only a backstop.
 */
export const HULC_REASON_MAX = 500;

/** Inline error for a confirm / attach reason, or undefined when it can be sent. */
export function reasonFieldError(reason: string): HulcUiCode | undefined {
  const trimmed = reason.trim();
  if (!trimmed) return "missing_reason_text";
  if (trimmed.length > HULC_REASON_MAX) return "reason_too_long";
  return undefined;
}

/** A server 400 invalid_input on confirm / attach is about the reason: say so under the field. */
export function reasonServerCode(code: HulcUiCode): HulcUiCode {
  return code === "invalid_input" ? "check_reason" : code;
}
export const SCHOOL_MAX = 120;
export const PRAYER_MAX = 2000;
export const EMAIL_MAX = 320;

/** A light check only; the server decides. */
export function emailLooksOk(value: string): boolean {
  const trimmed = value.trim();
  const at = trimmed.indexOf("@");
  return at > 0 && trimmed.indexOf("@", at + 1) === -1 && trimmed.slice(at + 1).includes(".") && !/\s/.test(trimmed);
}

export type PhoneResult = { ok: true; e164: string } | { ok: false; code: HulcUiCode };

/** Backend's limit on the raw number (src/lib/hulc/connect.ts phoneField: trimmed, 1–40 chars). */
export const PHONE_MAX = 40;

/**
 * A WhatsApp number, checked with EXACTLY Backend's rule (src/lib/hulc/connect.ts: trimmed,
 * 1–40 characters, and normalizePhoneE164 from src/lib/phone.ts, default region ZA, accepts
 * it), for the adult's number and the guardian's alike. Any country: "082 555 0100" and
 * "82 555 0100" are South African, "+44 7700 900123" is British. Never stricter than the
 * server. The two failure codes only pick our wording.
 */
export function normaliseWhatsapp(input: string): PhoneResult {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, code: "missing_phone" };
  if (trimmed.length > PHONE_MAX) return { ok: false, code: "invalid_phone" };
  const e164 = normalizePhoneE164(trimmed);
  if (e164) return { ok: true, e164 };
  return { ok: false, code: trimmed.replace(/\D/g, "").length < 9 ? "phone_too_short" : "invalid_phone" };
}

function clean(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function orNull(value: string): string | null {
  const cleaned = clean(value);
  return cleaned ? cleaned : null;
}

export type FieldErrors<F extends string> = Partial<Record<F, HulcUiCode>>;

export function hasErrors(errors: Record<string, unknown>): boolean {
  return Object.values(errors).some(Boolean);
}

// ---------------------------------------------------------------------------
// Connect card
// ---------------------------------------------------------------------------

export type YesNo = "yes" | "no" | null;

export interface ConnectDraft {
  firstName: string;
  lastName: string;
  whatsapp: string;
  responses: HulcResponse[];
  prayerNeed: string;
  isAdult: YesNo;
  consent: boolean;
  /** Under-18 form only. */
  school: string;
  guardianName: string;
  guardianWhatsapp: string;
  guardianRelationship: HulcGuardianRelationship | "";
  /** "My parent / guardian is aware". Optional, never required. PROVISIONAL wording. */
  guardianAware: boolean;
  /** Honeypot. A person never sees it, so it stays empty. */
  website: string;
}

/** Field keys are the contract's (HULC_CONNECT_FIELDS), so server field errors map onto them. */
export type ConnectField =
  | "firstName"
  | "lastName"
  | "whatsapp"
  | "responses"
  | "prayerNeed"
  | "isAdult"
  | "school"
  | "guardianName"
  | "guardianWhatsapp"
  | "guardianRelationship"
  | "consent"
  /** The Turnstile check. Never set by validateConnect; the card checks it beside the widget. */
  | "turnstileToken";

/** Summary order, top of the form to the bottom. */
export const CONNECT_FIELD_ORDER: readonly ConnectField[] = [
  "firstName",
  "lastName",
  "whatsapp",
  "responses",
  "prayerNeed",
  "isAdult",
  "school",
  "guardianName",
  "guardianWhatsapp",
  "guardianRelationship",
  "consent",
  "turnstileToken",
];

export function emptyConnectDraft(): ConnectDraft {
  return {
    firstName: "",
    lastName: "",
    whatsapp: "",
    responses: [],
    prayerNeed: "",
    isAdult: null,
    consent: false,
    school: "",
    guardianName: "",
    guardianWhatsapp: "",
    guardianRelationship: "",
    guardianAware: false,
    website: "",
  };
}

/** Any guardian detail typed or picked (the aware tick doesn't count). */
export function hasGuardianDetail(draft: Pick<ConnectDraft, "guardianName" | "guardianWhatsapp" | "guardianRelationship">): boolean {
  return !!clean(draft.guardianName) || !!draft.guardianWhatsapp.trim() || !!draft.guardianRelationship;
}

export function validateConnect(draft: ConnectDraft): FieldErrors<ConnectField> {
  const errors: FieldErrors<ConnectField> = {};
  if (!clean(draft.firstName)) errors.firstName = "missing_first_name";
  if (draft.isAdult === null) errors.isAdult = "missing_age_answer";

  if (draft.isAdult === "no") {
    if (!clean(draft.school)) errors.school = "missing_school";
    // The guardian is optional. Once a name, number or relationship is given, the name and
    // the WhatsApp number are both needed (as the server checks).
    if (hasGuardianDetail(draft)) {
      if (!clean(draft.guardianName)) errors.guardianName = "missing_guardian_name";
      if (!draft.guardianWhatsapp.trim()) errors.guardianWhatsapp = "missing_guardian_phone";
      else {
        const phone = normaliseWhatsapp(draft.guardianWhatsapp);
        if (!phone.ok) errors.guardianWhatsapp = phone.code;
      }
    }
    return errors;
  }

  const phone = normaliseWhatsapp(draft.whatsapp);
  if (!phone.ok) errors.whatsapp = phone.code;
  if (!draft.consent) errors.consent = "missing_consent";
  return errors;
}

export interface CardKeys {
  /** The token from the QR link. */
  token: string;
  /** The Turnstile widget's response for THIS send (one token per submit, never reused). */
  turnstileToken: string;
}

/**
 * The request body for a valid draft, or null. An under-18 body never carries the young
 * person's own number, tonight's responses, a prayer need or consent, and carries guardian
 * fields only when they were filled in (the aware tick only when ticked). campusId is left
 * out: the server uses the token's campus. No idempotencyKey: the card is never replayed
 * (a retry needs a fresh Turnstile token, so it is a new send).
 */
export function toConnectBody(draft: ConnectDraft, keys: CardKeys): HulcConnectBody | null {
  if (hasErrors(validateConnect(draft)) || !keys.turnstileToken) return null;
  if (draft.isAdult === "no") {
    const body: HulcConnectMinorBody = {
      token: keys.token,
      turnstileToken: keys.turnstileToken,
      isAdult: false,
      firstName: clean(draft.firstName).slice(0, NAME_MAX),
      lastName: orNull(draft.lastName)?.slice(0, NAME_MAX) ?? null,
      school: clean(draft.school).slice(0, SCHOOL_MAX),
      website: draft.website,
    };
    if (hasGuardianDetail(draft)) {
      // Validation above guarantees both the name and a valid number here.
      const phone = normaliseWhatsapp(draft.guardianWhatsapp);
      if (!phone.ok) return null;
      body.guardianName = clean(draft.guardianName).slice(0, NAME_MAX);
      body.guardianWhatsapp = phone.e164;
      if ((HULC_GUARDIAN_RELATIONSHIPS as readonly string[]).includes(draft.guardianRelationship)) {
        body.guardianRelationship = draft.guardianRelationship as HulcGuardianRelationship;
      }
    }
    if (draft.guardianAware) body.guardianAware = true;
    return body;
  }
  const phone = normaliseWhatsapp(draft.whatsapp);
  if (!phone.ok) return null;
  const responses = [...new Set(draft.responses)];
  const body: HulcConnectAdultBody = {
    token: keys.token,
    turnstileToken: keys.turnstileToken,
    isAdult: true,
    firstName: clean(draft.firstName).slice(0, NAME_MAX),
    lastName: orNull(draft.lastName)?.slice(0, NAME_MAX) ?? null,
    whatsapp: phone.e164,
    responses,
    prayerNeed: responses.includes("need_prayer") ? (orNull(draft.prayerNeed)?.slice(0, PRAYER_MAX) ?? null) : null,
    consent: true,
    website: draft.website,
  };
  return body;
}

// ---------------------------------------------------------------------------
// Host: add a guest (adults only in phase 1)
// ---------------------------------------------------------------------------

export interface GuestDraft {
  firstName: string;
  lastName: string;
  whatsapp: string;
  /** Optional, only alongside a number. */
  email: string;
  noContact: boolean;
  responses: HulcResponse[];
  /** The host confirms the guest agreed to the consent text read to them. Sent as consentConfirmed. */
  consent: boolean;
}

export type GuestField = "firstName" | "lastName" | "whatsapp" | "email" | "responses" | "consent";

export const GUEST_FIELD_ORDER: readonly GuestField[] = ["firstName", "lastName", "whatsapp", "email", "responses", "consent"];

export function emptyGuestDraft(): GuestDraft {
  return { firstName: "", lastName: "", whatsapp: "", email: "", noContact: false, responses: [], consent: false };
}

export function validateGuest(draft: GuestDraft): FieldErrors<GuestField> {
  const errors: FieldErrors<GuestField> = {};
  if (!clean(draft.firstName)) errors.firstName = "missing_first_name";
  if (!draft.noContact) {
    const phone = normaliseWhatsapp(draft.whatsapp);
    if (!phone.ok) errors.whatsapp = phone.code;
    if (draft.email.trim() && !emailLooksOk(draft.email)) errors.email = "invalid_email";
    // A number needs the host's consent tick (contract: consentConfirmed).
    if (!draft.consent) errors.consent = "missing_consent";
  }
  return errors;
}

/**
 * HulcAddGuestBody for a valid draft, or null. With a number: consentConfirmed true (and the
 * email, if given). No contact: no number, no email, and no consentConfirmed at all.
 */
export function toGuestBody(draft: GuestDraft, idempotencyKey: string): (HulcAddGuestBody & { idempotencyKey: string }) | null {
  if (hasErrors(validateGuest(draft))) return null;
  const body: HulcAddGuestBody & { idempotencyKey: string } = {
    idempotencyKey,
    firstName: clean(draft.firstName).slice(0, NAME_MAX),
    lastName: orNull(draft.lastName)?.slice(0, NAME_MAX) ?? null,
    whatsapp: null,
    responses: [...new Set(draft.responses)],
  };
  if (!draft.noContact) {
    const phone = normaliseWhatsapp(draft.whatsapp);
    if (!phone.ok) return null;
    body.whatsapp = phone.e164;
    const email = draft.email.trim().toLowerCase();
    if (email) body.email = email.slice(0, EMAIL_MAX);
    body.consentConfirmed = true;
  }
  return body;
}
