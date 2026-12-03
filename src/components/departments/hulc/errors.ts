/**
 * HULC error codes and their fixed copy.
 *
 * The server's text is never shown. A response is reduced to a known code (only the body's
 * `code` is read, and it must be one of Backend's HULC_ERROR_CODES), and the code picks the
 * sentence. Field errors are reduced to their field KEYS; each key picks our own sentence.
 */
import { HULC_CORE_TEAM_CAP, HULC_ERROR_CODES, type HulcErrorCode as HulcServerCode } from "@/lib/hulc/contract";
import { HULC_HOST_NIGHT_MAX_DAYS_AHEAD } from "@/lib/hulc/grants";

export type { HulcServerCode };

/** Codes that only ever come from this side: no network, and the form checks. */
export const HULC_CLIENT_CODES = [
  "offline",
  "network",
  "unknown",
  // Field checks (connect card, add guest, invites)
  "invalid_phone",
  "phone_too_short",
  "missing_phone",
  "missing_first_name",
  "check_last_name",
  "missing_school",
  "missing_age_answer",
  "missing_consent",
  "missing_guardian_name",
  "missing_guardian_phone",
  "check_relationship",
  "check_responses",
  "check_prayer",
  "check_note",
  "check_quantity",
  "missing_reason",
  "missing_reason_text",
  // Confirm / attach reason: over 500 characters (client), or a server 400 invalid_input
  "reason_too_long",
  "check_reason",
  "check_next_step",
  "missing_channel",
  "missing_stage",
  "missing_role",
  "missing_name",
  "invalid_email",
  "missing_campus",
  "missing_night",
  "missing_password",
  "invite_expired",
  "invite_email_mismatch",
  // The connect card's Turnstile check: no token yet, or fieldErrors.turnstileToken
  "turnstile_retry",
  // The check's script didn't load
  "turnstile_unavailable",
  // Per-screen wording for codes the server sends everywhere
  "card_no_signal",
  "card_rate_limited",
  "guest_rate_limited",
  "invite_rate_limited",
  // Campus host: at most 3 nights per 24h UTC window (POST nights 429)
  "night_create_rate_limited",
  "cannot_open_person",
  "host_night_too_far",
  "host_night_over",
  // 401, or 403 forbidden / not_authenticated, from a signed-in HULC call: the screen is replaced
  "access_lost",
  // An outbox item more than 24 hours old: dropped, never sent
  "outbox_expired",
  // Host add: a 403 that carries fieldErrors.whatsapp (only hosts / captains / admins may add a number)
  "check_number",
  // A neutral "can't open" for a 404 on something other than a person (a reconnect request, a held capture)
  "cannot_open",
  // Create a night
  "missing_night_type",
  "check_starts_at",
  // The night's QR link: none can be made for a closed night
  "link_night_closed",
] as const;

export type HulcClientCode = (typeof HULC_CLIENT_CODES)[number];

/** Every code the UI can show. */
export type HulcUiCode = HulcServerCode | HulcClientCode;

const SERVER_CODES: ReadonlySet<string> = new Set(HULC_ERROR_CODES);
const ALL_CODES: ReadonlySet<string> = new Set<string>([...HULC_ERROR_CODES, ...HULC_CLIENT_CODES]);

/** Extra words the caller may know (never from the server). */
export interface ErrorContext {
  /** owner_at_cap: the name of the owner that was picked, from the owner list. */
  ownerName?: string | null;
  /** owner_at_cap: the viewer tried to take the person themselves. */
  self?: boolean;
}

type Message = string | ((ctx: ErrorContext) => string);

const MESSAGES: Record<HulcUiCode, Message> = {
  // Backend's codes
  invalid_input: "Please check the highlighted fields.",
  not_authenticated: "Your sign-in has run out. Sign in again, then try again.",
  forbidden: "You can’t do that with your role.",
  not_found: "We couldn’t find that. It may have been moved or closed.",
  card_closed: "This card isn’t open right now. Ask someone on the team for tonight’s QR code.",
  rate_limited: "Too many tries. Wait a minute, then try again.",
  night_closed: "This night is already closed.",
  gap_unresolved: "Add or explain every gap before you close the night.",
  owner_at_cap: ({ ownerName, self }) =>
    self
      ? `You already have ${HULC_CORE_TEAM_CAP} people. Ask your captain to choose someone else.`
      : ownerName
        ? `${ownerName} already has ${HULC_CORE_TEAM_CAP} people. Choose someone else.`
        : `They already have ${HULC_CORE_TEAM_CAP} people. Choose someone else.`,
  owner_not_eligible: ({ self }) =>
    self ? "You can’t take people on this campus." : "That person can’t follow up people on this campus. Choose someone else.",
  already_owned: "Someone already took this person.",
  person_not_contactable: "This person asked us not to contact them, so they can’t be given to anyone.",
  already_granted: "They already have this role here.",
  consent_unavailable: "Sign-up isn’t open yet. Ask your captain.",
  opt_out_locked: "This person asked us not to contact them. Only a captain can undo that, with a reason.",
  cannot_grant_self: "You can’t give a role to your own account.",
  busy: "Please try again.",
  server_error: "That didn’t go through. Please try again.",
  agreement_required: "Please read and agree to the volunteer agreement first.",
  agreement_outdated: "The volunteer agreement has changed. Please read the new one.",
  existing_login_needs_admin_link: "This email already has a Hub or Store login. Ask an FFSA admin to link it before it can be given a HULC role.",
  minor_not_allowed: "This person is under 18, so their answers can’t be added and they can’t be reconnected.",
  already_resolved: "Someone has already dealt with this request.",
  use_confirm_reconnect: "This person asked to be contacted again. Confirm that from the inbox instead.",
  // Ours
  offline: "You’re offline. It’s saved on this phone and will send when you’re back online.",
  network: "That didn’t go through. Check your connection and try again.",
  unknown: "Something went wrong. Please try again.",
  invalid_phone: "That number doesn’t look right. For a number outside South Africa, start with + and the country code.",
  phone_too_short: "That number looks too short. Check it and try again.",
  missing_phone: "Add a WhatsApp number.",
  missing_first_name: "Add a first name.",
  check_last_name: "Check the surname.",
  missing_school: "Add a school or campus.",
  missing_age_answer: "Please choose one.",
  missing_consent: "We need your OK before we can message you.",
  missing_guardian_name: "Add the parent or guardian’s name.",
  missing_guardian_phone: "Add the parent or guardian’s WhatsApp number.",
  check_relationship: "Choose how they’re related.",
  check_responses: "Check what you picked for tonight.",
  check_prayer: "Check the prayer need. It can be up to 2,000 characters.",
  check_note: "Check the note. It can be up to 500 characters.",
  check_quantity: "Check how many.",
  missing_reason: "Choose a reason.",
  missing_reason_text: "Add a reason.",
  reason_too_long: "Keep the reason to 500 characters or fewer.",
  check_reason: "Check the reason. Write a few words, up to 500 characters.",
  check_next_step: "Check the next step. It can be up to 200 characters.",
  missing_channel: "Choose how you were in touch.",
  missing_stage: "Choose a stage.",
  missing_role: "Choose a role.",
  missing_name: "Add their name.",
  invalid_email: "That email doesn’t look right.",
  missing_campus: "Choose a campus.",
  missing_night: "Choose the night they’re hosting.",
  missing_password: "Add a password of at least 8 characters.",
  invite_expired: "This invite has expired. Ask your captain for a new one.",
  invite_email_mismatch: "Sign in with the email address the invite was sent to.",
  turnstile_retry: "Please try the check again.",
  turnstile_unavailable: "The check didn’t load. Check your connection, then reload the page.",
  card_no_signal: "No signal. Check your connection and try again.",
  card_rate_limited: "Lots of people are sending right now. Please try again in a minute.",
  guest_rate_limited: "You’ve added a lot of guests this hour. Try again a bit later.",
  invite_rate_limited: "You’ve sent a lot of invites. Try again later.",
  night_create_rate_limited: "You’ve already started 3 nights today. This resets at 2am. Ask a captain if you need another.",
  cannot_open_person: "We can’t open this person.",
  host_night_too_far: `Hosts can only be added up to ${HULC_HOST_NIGHT_MAX_DAYS_AHEAD} days before the night.`,
  host_night_over: "That night is already over. Choose another night.",
  access_lost: "You don’t have access to HULC any more.",
  outbox_expired: "This waited on the phone for more than a day, so it wasn’t sent.",
  check_number: "Check this number.",
  cannot_open: "We can’t open this.",
  missing_night_type: "Choose the kind of night.",
  check_starts_at: "Check the date and time.",
  link_night_closed: "This night is closed, so its QR code can’t be shown.",
};

/**
 * Codes that mean "try again later", however many times. server_error is not here: the outbox
 * gives it 3 attempts in total, then drops it (outbox.ts failureVerdict).
 */
export const RETRYABLE_CODES: ReadonlySet<HulcUiCode> = new Set<HulcUiCode>([
  "network",
  "offline",
  "rate_limited",
  // 409 after the server's own retry: nothing was saved, so trying again is safe.
  "busy",
]);

export function isHulcServerCode(value: unknown): value is HulcServerCode {
  return typeof value === "string" && SERVER_CODES.has(value);
}

export function isHulcUiCode(value: unknown): value is HulcUiCode {
  return typeof value === "string" && ALL_CODES.has(value);
}

/** Fixed copy for a code. Anything unknown, or not a string, gets the generic sentence. */
export function hulcErrorMessage(code: unknown, ctx: ErrorContext = {}): string {
  const message = isHulcUiCode(code) ? MESSAGES[code] : MESSAGES.unknown;
  return typeof message === "function" ? message(ctx) : message;
}

/**
 * Reads only the body's `code` and checks it against Backend's codes (and ours).
 * `error`, `message` and every other field are ignored.
 */
export function errorCodeFromResponse(body: unknown): HulcUiCode {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "unknown";
  const code = (body as Record<string, unknown>).code;
  return isHulcUiCode(code) ? code : "unknown";
}

/** A code for an HTTP status when the body carries none we know. */
export function errorCodeFromStatus(status: number): HulcUiCode {
  if (status === 401) return "not_authenticated";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server_error";
  if (status === 400 || status === 422) return "invalid_input";
  return "unknown";
}

const FIELD_KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

/**
 * The KEYS of a body's fieldErrors (never the values). Odd-looking keys are dropped.
 * Pass `allowed` to keep only keys the screen knows.
 */
export function fieldKeysFromResponse(body: unknown, allowed?: readonly string[]): string[] {
  if (!body || typeof body !== "object") return [];
  const fieldErrors = (body as Record<string, unknown>).fieldErrors;
  if (!fieldErrors || typeof fieldErrors !== "object" || Array.isArray(fieldErrors)) return [];
  const keys = Object.keys(fieldErrors).filter((key) => FIELD_KEY.test(key));
  return allowed ? keys.filter((key) => allowed.includes(key)) : keys;
}

/**
 * Our sentence for a field the server refused, by the contract's field key.
 * The server's sentence for the field is never used.
 */
const FIELD_CODE: Record<string, HulcClientCode> = {
  firstName: "missing_first_name",
  lastName: "check_last_name",
  whatsapp: "invalid_phone",
  email: "invalid_email",
  school: "missing_school",
  isAdult: "missing_age_answer",
  consent: "missing_consent",
  consentConfirmed: "missing_consent",
  responses: "check_responses",
  prayerNeed: "check_prayer",
  guardianName: "missing_guardian_name",
  guardianWhatsapp: "invalid_phone",
  guardianRelationship: "check_relationship",
  campusId: "missing_campus",
  nightId: "missing_night",
  role: "missing_role",
  reason: "missing_reason",
  quantity: "check_quantity",
  note: "check_note",
  nextStep: "check_next_step",
  channel: "missing_channel",
  stage: "missing_stage",
  turnstileToken: "turnstile_retry",
  nightTypeId: "missing_night_type",
  startsAt: "check_starts_at",
};

export function fieldErrorCode(fieldKey: string): HulcUiCode {
  return Object.prototype.hasOwnProperty.call(FIELD_CODE, fieldKey) ? FIELD_CODE[fieldKey]! : "invalid_input";
}
