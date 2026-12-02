// HULC Follow-up: the shared API contract between Backend, Data and UI.
//
// Backend owns this file. Pure types and constants only, so client
// components, route handlers and tests can all import it. Database enums,
// row shapes, RPC shapes and SQLSTATEs are Hub Data's, in ./db-types.ts
// (contract doc: docs/contracts/hulc-phase1.md). They are re-exported here,
// never restated.
//
// Phase 1 scope: connect card, host night (counters, add a guest, explain
// gaps, close), campus inbox with assigning. Decisions (Jack, 2 Dec 2026):
//   - Under-18s give no number or email of their own and answer no
//     questions. A parent / guardian contact is allowed.
//   - Captains AND core team see the campus inbox.
//   - No cap on captains (or national / FFSA admins). Core team are capped
//     at HULC_CORE_TEAM_CAP active people; the database refuses past it
//     (owner_at_cap).
//   - Google sign-in stays off. Email invite only.
//
// Every error body is { error: string; code: HulcErrorCode; fieldErrors? }.
// `error` is plain English for people; UI should switch on `code`.

import type {
  HulcCaptureSource,
  HulcCountKind,
  HulcGapKind,
  HulcGapReason,
  HulcNightStatus,
  HulcResponse,
  HulcRole,
  HulcScopeType,
  HulcSideState,
  HulcStage,
} from "./db-types";

export {
  HULC_CAPTURE_SOURCES,
  HULC_CORE_TEAM_CAP,
  HULC_COUNT_KINDS,
  HULC_DEPARTMENT_SLUG,
  HULC_GAP_KINDS,
  HULC_GAP_REASONS,
  HULC_GUARDIAN_RELATIONSHIPS,
  HULC_NIGHT_STATUSES,
  HULC_RESPONSES,
  HULC_ROLES,
  HULC_SCOPE_TYPES,
  HULC_SIDE_STATES,
  HULC_STAGES,
} from "./db-types";
export type {
  HulcCaptureSource,
  HulcCountKind,
  HulcGapKind,
  HulcGapReason,
  HulcGuardianRelationship,
  HulcNightStatus,
  HulcResponse,
  HulcRole,
  HulcScopeType,
  HulcSideState,
  HulcStage,
} from "./db-types";

/* ------------------------------------------------------------------ */
/* Where it lives                                                      */
/* ------------------------------------------------------------------ */

/** Signed-in home of the service. HULC-role-only viewers land here. */
export const HULC_FOLLOW_UP_HREF = "/departments/hulk/follow-up" as const;
/** Public connect card page (UI) and its submit route (Backend). */
export const HULC_CONNECT_PAGE_PREFIX = "/connect/hulc" as const;
export const HULC_CONNECT_API = "/api/hulc/connect" as const;
/** Signed-in API base. `slug` must be HULC_DEPARTMENT_SLUG ("hulk"), else 404. */
export const hulcApiBase = (slug: string = "hulk") => `/api/departments/${slug}/hulc` as const;

/* ------------------------------------------------------------------ */
/* Access flags (env, read at request time, on only for exact "true")  */
/* ------------------------------------------------------------------ */

/** Signed-in service (follow-up, nights, inbox) and the HULC landing. Default off. */
export const HULC_FOLLOW_UP_FLAG = "HULC_FOLLOW_UP_ENABLED" as const;
/** Live public connect card. Default off until POPIA sign-off. */
export const HULC_CONNECT_LIVE_FLAG = "HULC_CONNECT_CARD_LIVE" as const;
/**
 * Turnstile secret (server) and site key (public, for UI). Env names only:
 * Backend sets nothing. With the card flag on and no secret the card is
 * closed (card_closed), so it cannot go live without Turnstile.
 */
export const HULC_TURNSTILE_SECRET_ENV = "HULC_TURNSTILE_SECRET_KEY" as const;
export const HULC_TURNSTILE_SITE_KEY_ENV = "NEXT_PUBLIC_HULC_TURNSTILE_SITE_KEY" as const;
/** The card's widget MUST be rendered with this action; the server rejects any other (defence in depth). */
export const HULC_TURNSTILE_ACTION = "hulc-connect" as const;
/** Optional comma-separated allow-list of widget hostnames; default is the hostname the request came in on. Read by name, never set here. */
export const HULC_TURNSTILE_HOSTNAMES_ENV = "HULC_TURNSTILE_HOSTNAMES" as const;

/* ------------------------------------------------------------------ */
/* Role groups (Backend's pre-checks; Data's RLS and RPCs are the wall) */
/* ------------------------------------------------------------------ */

/** See the campus inbox (Jack: captains AND core team). */
export const HULC_INBOX_ROLES = ["national_admin", "captain", "core_team"] as const satisfies readonly HulcRole[];
/** Assign anyone eligible (core team may only take a person themselves, from the inbox). */
export const HULC_ASSIGNER_ROLES = ["national_admin", "captain"] as const satisfies readonly HulcRole[];
/** Schedule / open a night on a campus. Running a night is hulc_can_run_night (admin, national admin, captain, its hosts). */
export const HULC_NIGHT_CREATE_ROLES = ["national_admin", "captain", "host"] as const satisfies readonly HulcRole[];

/* ------------------------------------------------------------------ */
/* Error codes                                                         */
/* ------------------------------------------------------------------ */

export const HULC_ERROR_CODES = [
  "invalid_input", // 400, fieldErrors by field (also HU005, HU006, 22023, 23514)
  "not_authenticated", // 401
  "forbidden", // 403 (signed in, not allowed; 42501)
  "not_found", // 404 (also: not visible (P0002), any slug other than hulk, or the service flag off)
  "card_closed", // 404 public card: flag off, unknown / revoked token, closed night, or no active consent text
  "rate_limited", // 429, Retry-After header
  "night_closed", // 409 HU004
  "gap_unresolved", // 409 HU003; body carries gaps
  "owner_at_cap", // 409 HU001: a core team owner already has HULC_CORE_TEAM_CAP active people
  "owner_not_eligible", // 409 HU002
  "already_owned", // 409 core team tried to take a person who already has an owner
  "existing_login_needs_admin_link", // 409 invite: the email already has a Hub / Store login the invite did not create; an FFSA admin must link it
  "person_not_contactable", // 409 HU009: opted out or merged
  "cannot_grant_self", // 403 a caller can never grant any role to their own account
  "already_granted", // 409 the person already holds that live role there (hosts: expiry is extended instead)
  "consent_unavailable", // 409 no active consent text yet, so a host cannot record a guest's consent
  "opt_out_locked", // 409 22023 opt_out_locked: a captain reverses the opt-out with a reason
  "busy", // 409 40001 after one retry: try again
  "server_error", // 500, never database text
] as const;
export type HulcErrorCode = (typeof HULC_ERROR_CODES)[number];

export type HulcErrorBody = {
  error: string;
  code: HulcErrorCode;
  fieldErrors?: Record<string, string>;
};

/* ------------------------------------------------------------------ */
/* Public connect card: POST /api/hulc/connect                        */
/* ------------------------------------------------------------------ */

/**
 * Body cap 16 KB. Unknown fields are ignored. `website` is the honeypot
 * (must be empty or absent). `idempotencyKey` is a client UUID per card, so
 * offline retries never create a second capture.
 *
 * Success is always 201 { ok: true } (also for a tripped honeypot, a repeat
 * idempotency key, and every capture outcome: new, matched, already saved,
 * opted out, out of scope, reconnect). No ids, outcome flags or contact fields
 * are ever returned. Every answer, success or refusal, takes at least 1000 ms
 * (HULC_CONNECT_RESPONSE_FLOOR_MS) so timing can't tell a new number from a
 * known one.
 *
 * 404 { code: "card_closed" } while HULC_CONNECT_CARD_LIVE is not "true",
 * while HULC_TURNSTILE_SECRET_KEY or HULC_TURNSTILE_HOSTNAMES is not set (fail closed), and while there
 * is no active consent text (wording pending POPIA).
 *
 * `turnstileToken` (required): the Cloudflare Turnstile widget's response
 * token (the widget's `cf-turnstile-response`). The widget MUST be rendered
 * with action HULC_TURNSTILE_ACTION ("hulc-connect"); a token for another
 * action, or for a hostname not in the required HULC_TURNSTILE_HOSTNAMES, is refused like any bad token. One token per
 * submit, BUT a replay of an idempotencyKey we already saved answers the same
 * 201 no-op before the token is checked, so a double tap or offline retry of a
 * saved card never shows an error. A retry of a card that was NOT saved needs a
 * fresh widget token.
 * Missing or empty: 400 invalid_input with fieldErrors.turnstileToken. A
 * token Cloudflare rejects: 400 invalid_input with fieldErrors.turnstileToken
 * ("Please try the check again"). Cloudflare unreachable: 500 server_error.
 */
export type HulcConnectAdultBody = {
  /** hulc_connect_links.token, 32–64 of [A-Za-z0-9_-]. */
  token: string;
  turnstileToken: string;
  /** Optional: the server makes one when absent (Data may require a key). Send one to make offline retries safe. */
  idempotencyKey?: string;
  isAdult: true;
  firstName: string;
  lastName?: string | null;
  /** Required. Any format normalizePhoneE164 accepts (default region ZA). */
  whatsapp: string;
  email?: string | null;
  /** Campus chosen on the card. Must belong to the token's region; defaults to the token's campus. */
  campusId?: string | null;
  responses: HulcResponse[];
  /** Kept only when responses includes need_prayer. Max 2000. */
  prayerNeed?: string | null;
  /** Must be true. The server snapshots the active consent wording. */
  consent: true;
  website?: string;
};

/**
 * PROVISIONAL (Lead correction, 2 Dec; until POPIA sign-off). Jack: "Yes,
 * allow a parent or guardian contact for under-18s" — allowed, not required.
 * guardianName, guardianWhatsapp and guardianAware are each optional. If ANY
 * of name, WhatsApp or relationship is given, both a name and a contact
 * method are required. The only contact method is WhatsApp: Data's
 * hulc_person_contacts has no guardian email column (name, whatsapp_e164,
 * relationship only). The aware-tick wording is a placeholder.
 */
export type HulcConnectMinorBody = {
  token: string;
  turnstileToken: string;
  /** Optional: the server makes one when absent (Data may require a key). Send one to make offline retries safe. */
  idempotencyKey?: string;
  isAdult: false;
  firstName: string;
  lastName?: string | null;
  /** School or campus as typed / picked. Max 120. */
  school: string;
  guardianName?: string | null;
  guardianWhatsapp?: string | null;
  guardianRelationship?: "parent" | "guardian" | "other" | null;
  /** Optional. True records the placeholder awareness wording (not consent). */
  guardianAware?: true;
  website?: string;
};

export type HulcConnectBody = HulcConnectAdultBody | HulcConnectMinorBody;
export type HulcConnectOk = { ok: true };

/** Field keys that may appear in fieldErrors for the connect card. */
export const HULC_CONNECT_FIELDS = [
  "token",
  "turnstileToken",
  "idempotencyKey",
  "isAdult",
  "firstName",
  "lastName",
  "whatsapp",
  "email",
  "campusId",
  "responses",
  "prayerNeed",
  "consent",
  "school",
  "guardianName",
  "guardianWhatsapp",
  "guardianRelationship",
  "guardianAware",
] as const;
export type HulcConnectField = (typeof HULC_CONNECT_FIELDS)[number];

/* ------------------------------------------------------------------ */
/* Nights: /api/departments/hulk/hulc/nights…                          */
/* ------------------------------------------------------------------ */

export type HulcNightSummary = {
  id: string;
  campusId: string;
  campusName: string;
  nightTypeName: string;
  title: string | null;
  location: string | null;
  startsAt: string; // ISO
  status: HulcNightStatus;
};

export type HulcCounts = Record<HulcCountKind, number>;

/** One row of hulc_night_gap_status. missing = max(counted - added - explained, 0). */
export type HulcGapLine = {
  kind: HulcGapKind;
  counted: number;
  /** Captains, national admins and FFSA admins only. Left out for hosts (#844 review F1c): it differs by match type. */
  added?: number;
  explained: number;
  missing: number;
};

export type HulcNightDetail = HulcNightSummary & {
  counts: HulcCounts;
  /** Captures at this night, by how they came in. */
  added: { total: number; connectCard: number; hostAdded: number; afterTheNight: number };
  gaps: HulcGapLine[];
  /** True when every gap line has missing === 0 and the night is not closed. */
  canClose: boolean;
};

/** peopleAdded matches hulc_night_capture_counts (Data 4b04b319): distinct people, including the matched person on an out-of-scope capture. withOwner / waitingForOwner stay on attached, unmerged people only. */
export type HulcCloseResult = {
  peopleAdded: number;
  /** withOwner / waitingForOwner: captains, national admins and FFSA admins only. For a host `peopleAdded` is the capture total and these are left out (#844 review F1c; contract §8 item 1 is not followed for hosts on purpose). */
  withOwner?: number;
  waitingForOwner?: number;
};

// GET  /nights                     ?status=&campusId=          -> { nights: HulcNightSummary[] }
// POST /nights                     HulcCreateNightBody         -> 201 { night: HulcNightSummary }
// GET  /nights/:nightId                                        -> { night: HulcNightDetail }
// POST /nights/:nightId/counts     HulcCountBody               -> { counts: HulcCounts }
// GET  /nights/:nightId/guests                                 -> { guests: HulcNightGuest[] }
// POST /nights/:nightId/guests     HulcAddGuestBody            -> 201 { guest: HulcAddGuestResult }
// POST /nights/:nightId/gaps       HulcExplainGapBody          -> { night: HulcNightDetail }
// POST /nights/:nightId/close      {}                          -> { night: HulcNightDetail, closed: HulcCloseResult }
//                                                                 | 409 gap_unresolved { gaps }

export type HulcCreateNightBody = {
  campusId: string;
  nightTypeId: string;
  title?: string | null;
  location?: string | null;
  /** ISO with offset. Defaults to now (status open); a future time is scheduled. */
  startsAt?: string | null;
};

/**
 * Absolute value (hulc_set_count is idempotent, so an offline retry is
 * safe). The screen sends the number it shows after a tap.
 */
/**
 * Exactly one of:
 *   value  absolute count (hulc_set_count): use it for offline replays;
 *   delta  tap-to-add (hulc_bump_count): atomic, floored at 0, 1 <= |delta| <= 1000, NOT idempotent.
 */
export type HulcCountBody = { kind: HulcCountKind; value: number; delta?: never } | { kind: HulcCountKind; delta: number; value?: never };

/**
 * Host adds a guest (adults only in phase 1). First name and number are enough.
 * PROVISIONAL (Lead, 2 Dec; until POPIA sign-off): with a number, the host
 * must tick `consentConfirmed` (the guest agreed to the active consent text
 * read to them); the guest then gets a CRM row like a card does.
 */
export type HulcAddGuestBody = {
  /** Optional: the server makes one when absent (Data may require a key). Send one to make offline retries safe. */
  idempotencyKey?: string;
  firstName: string;
  lastName?: string | null;
  /** Optional: "no contact" guests count for the night but do not reach the inbox. */
  whatsapp?: string | null;
  email?: string | null;
  responses?: HulcResponse[];
  /** Required (true) when whatsapp is given. */
  consentConfirmed?: boolean;
};

/**
 * IDENTICAL whether the guest is new, already known on this campus or
 * another, or a retry (#844 review F1; Lead's decision, provisional): the
 * host learns nothing about whether HULC already knew the number. No
 * personId, owner or campus. The host UI gets ids and names from
 * GET /nights/:id/guests (a same-campus match shows there by design).
 * Host add is limited to 60 per host per hour (429 rate_limited).
 */
export type HulcAddGuestResult = {
  outcome: "saved";
  noContact: boolean;
};

/**
 * One row per capture on the night, and NOTHING that says who the person is or
 * whether they already existed (#844 review F1b): no personId, no stage, no
 * campus. The row is keyed by Data's capture id. Every row has the same shape
 * whether the number was new, known at this campus, known at another campus
 * or opted out, so a host cannot use the list to probe numbers.
 *
 * Data's efef1b18 / 0867389f (D5 / MF1 addendum) close the database side: one
 * row per capture, typed name (or the placeholder "Card guest" for every
 * self-submitted card, whatever the age; Data 4b04b319 passes through as is),
 * opted-out, minor, merged and out-of-scope captures included, person_id and
 * stage always null, so the list length equals the night counts. (Provisional,
 * pending Jack.)
 */
export type HulcNightGuest = {
  captureId: string;
  firstName: string;
  source: HulcCaptureSource;
  capturedAt: string;
};

export type HulcExplainGapBody = { kind: HulcGapKind; reason: HulcGapReason; quantity?: number; note?: string | null };

export type HulcGapUnresolvedBody = HulcErrorBody & { code: "gap_unresolved"; gaps: HulcGapLine[] };

/* ------------------------------------------------------------------ */
/* Inbox and assign                                                    */
/* ------------------------------------------------------------------ */

// GET  /inbox                      ?campusId=            -> HulcInbox
//      campusId may be left out when the viewer's inbox grants cover exactly one campus.
// POST /people/:personId/assign    HulcAssignBody        -> { person: HulcAssignResult }

export type HulcOwnerOption = {
  userId: string;
  name: string;
  /** Highest of the person's live campus roles: captain > core_team > follow_up_helper. */
  role: Extract<HulcRole, "captain" | "core_team" | "follow_up_helper">;
  activeCount: number;
  /** Core team at HULC_CORE_TEAM_CAP (from hulc_owner_load). Captains are never at cap. */
  atCap: boolean;
};

export type HulcInboxPerson = {
  id: string;
  campusId: string;
  /** "Lerato M." (first name + last initial). Full names are on the person screen. */
  displayName: string;
  stage: HulcStage;
  sideState: HulcSideState | null;
  source: HulcCaptureSource;
  /** Short reason line from responses and the night, never prayer text: "Gave their life · Jesus Night · scanned". */
  summary: string;
  createdAt: string;
  /** Hours since capture, rounded down. */
  waitingHours: number;
  isMinor: boolean;
  ownerUserId: string | null;
  suggested: HulcOwnerOption | null;
};

export type HulcInbox = {
  campusId: string;
  campusName: string;
  /** People with no owner, oldest first. */
  people: HulcInboxPerson[];
  owners: HulcOwnerOption[];
  viewer: { userId: string; canAssignOthers: boolean };
  /**
   * Opted-out people who sent the card again and said yes (provisional, pending
   * Jack): they STAY opted out; only a captain or national admin clears it with
   * POST /people/:id/reverse-opt-out (reason required), which resolves the
   * request. (It uses Data's hulc_reverse_opt_out until Data's
   * hulc_confirm_reconnect lands.) Captains and national admins only; [] for everyone else.
   * "Name L." only, no contact details.
   */
  reconnectRequests: HulcReconnectRequest[];
};

export type HulcReconnectRequest = {
  id: string;
  personId: string;
  displayName: string;
  requestedAt: string;
};

/** "me" takes the person yourself (core team: only from the inbox). */
export type HulcAssignBody = { ownerUserId: string | "me" };

export type HulcAssignResult = { id: string; ownerUserId: string | null; stage: HulcStage };

/* ------------------------------------------------------------------ */
/* Viewer                                                              */
/* ------------------------------------------------------------------ */

export type HulcRoleGrant = {
  role: HulcRole;
  scopeType: HulcScopeType;
  /** region_id or campus_id; null for national scope. */
  scopeId: string | null;
  expiresAt: string | null;
};

/**
 * What the shell and pages need to know about the signed-in viewer.
 * fieldOnly: can use Follow-up but has no department detail and no budget
 * (core team, host, helper). Field-only viewers land on HULC_FOLLOW_UP_HREF,
 * see no department tabs, and skip the staff profile-completion block.
 */
export type HulcViewer = {
  canUseHulcFollowUp: boolean;
  fieldOnly: boolean;
  isFfsaAdmin: boolean;
  grants: HulcRoleGrant[];
};

/* ------------------------------------------------------------------ */
/* Person screen: /people/:personId…                                   */
/* ------------------------------------------------------------------ */

// GET  /people/:personId                 -> { person: HulcPersonDetail }   (logs view_person; view_contact / view_private when shown)
// POST /people/:personId/stage           HulcStageBody      -> { person: HulcPersonState }
// POST /people/:personId/next-step       HulcNextStepBody   -> { person: HulcPersonState }
// POST /people/:personId/contact-log     HulcContactLogBody -> 201 { contactLogId: string, person: HulcPersonState }
// POST /people/:personId/reverse-opt-out HulcReverseOptOutBody -> { person: HulcPersonState }  captain / national admin; 409 not opted out is invalid_input

export type HulcAccessLevel = "full" | "inbox" | "host";

export type HulcPersonState = {
  id: string;
  stage: HulcStage;
  sideState: HulcSideState | null;
  ownerUserId: string | null;
  nextStep: string | null;
  nextStepAt: string | null;
};

export type HulcPersonDetail = HulcPersonState & {
  access: HulcAccessLevel;
  campusId: string | null;
  firstName: string;
  /** Full surname only with 'full' access; otherwise the initial. */
  lastName: string | null;
  isMinor: boolean;
  schoolName: string | null;
  residence: string | null;
  yearOfStudy: number | null;
  source: HulcCaptureSource;
  createdAt: string;
  responses: HulcResponse[];
  optedOut: boolean;
  /** 'full' access only. */
  contact: {
    whatsapp: string | null;
    email: string | null;
    guardianName: string | null;
    guardianWhatsapp: string | null;
    guardianRelationship: "parent" | "guardian" | "other" | null;
  } | null;
  /** wa.me link with PLACEHOLDER opening text; 'full' access, adults with a number, not opted out. */
  whatsappLink: string | null;
  /** 'full' access only. */
  prayerNeeds: Array<{ body: string; createdAt: string }> | null;
  /** 'full' access only. */
  timeline: Array<{ kind: string; from: string | null; to: string | null; at: string }> | null;
};

/** sideState omitted / null keeps the current one; "clear" clears it. Opted out: 409 opt_out_locked. */
export type HulcStageBody = { stage: HulcStage; sideState?: HulcSideState | "clear" | null };
/** Reason 1-500 characters, required (PROVISIONAL pending Jack D1). */
export type HulcReverseOptOutBody = { reason: string };
export type HulcNextStepBody = { nextStep: string | null; nextStepAt?: string | null };
export type HulcContactLogBody = {
  channel: "whatsapp" | "call" | "sms" | "in_person" | "other";
  note?: string | null;
  /** Default true: moves new / assigned to contacted. */
  markContacted?: boolean;
};

/* ------------------------------------------------------------------ */
/* Team: /roles… (invite and grant; email invite only)                 */
/* ------------------------------------------------------------------ */

// GET  /roles?campusId=                  -> { grants: HulcGrant[] }   (captain / national admin / FFSA admin covering the campus)
// POST /roles                            HulcGrantBody -> 201 (new grant) | 200 (already held) { grant: HulcGrant, invite: HulcInviteResult }
// POST /roles/:roleId/revoke             {}            -> { grant: HulcGrant }

export type HulcGrant = {
  id: string;
  userId: string;
  role: HulcRole;
  scopeType: HulcScopeType;
  regionId: string | null;
  campusId: string | null;
  expiresAt: string | null;
};

/**
 * Grant a role to an email address. A new address gets an account and a
 * setup link by email (no Google sign-in). Hosts: give `nightId`; access
 * ends 7 days after that night starts, and they are added as its host.
 */
export type HulcGrantBody = {
  email: string;
  firstName: string;
  lastName?: string | null;
  role: HulcRole;
  scopeType: HulcScopeType;
  regionId?: string | null;
  campusId?: string | null;
  /** Required for host. */
  nightId?: string | null;
  note?: string | null;
};

/**
 * POST /roles answers { grant, invite: { status: "invited" } } and the invite
 * is the same for a new address and an existing account: the route never says
 * whether an account existed or an email went out.
 *   201  a NEW grant was written.
 *   200  the person already held that live role (idempotent re-invite; a host
 *        for another night gets the later expiry and the night added). The
 *        setup email is resent to anyone who has not finished setup.
 * Exceptions (all visible only to a caller who manages the grant):
 *   400  invalid email, or a deactivated account (one neutral message);
 *   409  existing_login_needs_admin_link: the email has a Hub or Store login
 *        the invite flow did not create, which only an FFSA admin may link;
 *   403  cannot_grant_self; 409 owner_at_cap and the other HU codes; 429 after
 *        30 invites per caller per hour.
 */
export type HulcInviteResult = { status: "invited" };
