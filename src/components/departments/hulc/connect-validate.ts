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
import type { HulcUiCode } from "./errors";

/** Contract limits. */
export const NAME_MAX = 80;
export const SCHOOL_MAX = 120;
export const PRAYER_MAX = 2000;

export type PhoneResult = { ok: true; e164: string } | { ok: false; code: HulcUiCode };

/**
 * A South African cellphone number as +27 and nine digits. Accepts "082 555 0100",
 * "82 555 0100", "+27 82 555 0100" and "0027825550100". Spaces, dashes and brackets are ignored.
 */
export function normaliseZaMobile(input: string): PhoneResult {
  const trimmed = input.trim();
  if (!trimmed) return { ok: false, code: "missing_phone" };
  if (!/^[+\d\s()-]+$/.test(trimmed)) return { ok: false, code: "invalid_phone" };
  let digits = trimmed.replace(/\D/g, "");
  const international = trimmed.startsWith("+") || digits.startsWith("00");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (international) {
    if (!digits.startsWith("27")) return { ok: false, code: "invalid_phone" };
    digits = digits.slice(2);
  } else if (digits.startsWith("27") && digits.length === 11) {
    digits = digits.slice(2);
  }
  if (digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length < 9) return { ok: false, code: "phone_too_short" };
  if (digits.length > 9 || digits.startsWith("0")) return { ok: false, code: "invalid_phone" };
  return { ok: true, e164: `+27${digits}` };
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
  | "consent";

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
    website: "",
  };
}

export function validateConnect(draft: ConnectDraft): FieldErrors<ConnectField> {
  const errors: FieldErrors<ConnectField> = {};
  if (!clean(draft.firstName)) errors.firstName = "missing_first_name";
  if (draft.isAdult === null) errors.isAdult = "missing_age_answer";

  if (draft.isAdult === "no") {
    if (!clean(draft.school)) errors.school = "missing_school";
    // Guardian name and number: both or neither (contract).
    const hasName = !!clean(draft.guardianName);
    const hasPhone = !!draft.guardianWhatsapp.trim();
    if (hasPhone) {
      const phone = normaliseZaMobile(draft.guardianWhatsapp);
      if (!phone.ok) errors.guardianWhatsapp = phone.code;
    }
    if (hasName && !hasPhone) errors.guardianWhatsapp = "guardian_pair";
    if (hasPhone && !hasName) errors.guardianName = "guardian_pair";
    return errors;
  }

  const phone = normaliseZaMobile(draft.whatsapp);
  if (!phone.ok) errors.whatsapp = phone.code;
  if (!draft.consent) errors.consent = "missing_consent";
  return errors;
}

export interface CardKeys {
  /** The token from the QR link. */
  token: string;
  /** One per card, reused on every retry. */
  idempotencyKey: string;
}

/**
 * The contract body for a valid draft, or null. An under-18 body never carries the young
 * person's own number, tonight's responses, a prayer need or consent. campusId is left out:
 * the server uses the token's campus.
 */
export function toConnectBody(draft: ConnectDraft, keys: CardKeys): HulcConnectBody | null {
  if (hasErrors(validateConnect(draft))) return null;
  if (draft.isAdult === "no") {
    const guardianName = orNull(draft.guardianName);
    const phone = draft.guardianWhatsapp.trim() ? normaliseZaMobile(draft.guardianWhatsapp) : null;
    const guardianWhatsapp = phone && phone.ok ? phone.e164 : null;
    const withGuardian = !!guardianName && !!guardianWhatsapp;
    const relationship = (HULC_GUARDIAN_RELATIONSHIPS as readonly string[]).includes(draft.guardianRelationship)
      ? (draft.guardianRelationship as HulcGuardianRelationship)
      : null;
    const body: HulcConnectMinorBody = {
      token: keys.token,
      idempotencyKey: keys.idempotencyKey,
      isAdult: false,
      firstName: clean(draft.firstName).slice(0, NAME_MAX),
      lastName: orNull(draft.lastName)?.slice(0, NAME_MAX) ?? null,
      school: clean(draft.school).slice(0, SCHOOL_MAX),
      guardianName: withGuardian ? guardianName!.slice(0, NAME_MAX) : null,
      guardianWhatsapp: withGuardian ? guardianWhatsapp : null,
      guardianRelationship: withGuardian ? relationship : null,
      website: draft.website,
    };
    return body;
  }
  const phone = normaliseZaMobile(draft.whatsapp);
  if (!phone.ok) return null;
  const responses = [...new Set(draft.responses)];
  const body: HulcConnectAdultBody = {
    token: keys.token,
    idempotencyKey: keys.idempotencyKey,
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
  noContact: boolean;
  responses: HulcResponse[];
  /** The host confirms the guest agreed to be contacted. Not sent: the contract has no field for it. */
  consent: boolean;
}

export type GuestField = "firstName" | "lastName" | "whatsapp" | "responses" | "consent";

export const GUEST_FIELD_ORDER: readonly GuestField[] = ["firstName", "lastName", "whatsapp", "responses", "consent"];

export function emptyGuestDraft(): GuestDraft {
  return { firstName: "", lastName: "", whatsapp: "", noContact: false, responses: [], consent: false };
}

export function validateGuest(draft: GuestDraft): FieldErrors<GuestField> {
  const errors: FieldErrors<GuestField> = {};
  if (!clean(draft.firstName)) errors.firstName = "missing_first_name";
  if (!draft.noContact) {
    const phone = normaliseZaMobile(draft.whatsapp);
    if (!phone.ok) errors.whatsapp = phone.code;
    if (!draft.consent) errors.consent = "missing_consent";
  }
  return errors;
}

export function toGuestBody(draft: GuestDraft, idempotencyKey: string): HulcAddGuestBody | null {
  if (hasErrors(validateGuest(draft))) return null;
  const phone = draft.noContact ? null : normaliseZaMobile(draft.whatsapp);
  return {
    idempotencyKey,
    firstName: clean(draft.firstName).slice(0, NAME_MAX),
    lastName: orNull(draft.lastName)?.slice(0, NAME_MAX) ?? null,
    whatsapp: phone && phone.ok ? phone.e164 : null,
    responses: [...new Set(draft.responses)],
  };
}
