// Public HULC connect card submit. No session. Copies the Missio connect
// card's patterns (capped body, honeypot, per-IP and global rate limits,
// HMAC rate key, same-number dedupe) without importing src/lib/missio/*.
//
// Live use stays behind HULC_CONNECT_CARD_LIVE (default off) until POPIA
// sign-off: while it is off every submit is 404 card_closed, before any read.
//
// Data contract: docs/contracts/hulc-phase1.md (service-role capture).
//
// CRM at capture (Jack, D2): a NEW adult's name, WhatsApp and email go to
// contacts through upsertContactWithDedup with NO label (a HULC label would
// be readable by every signed-in user and would hint at a faith response);
// the id is stored on hulc_people.contact_id. Responses and the prayer need
// go only to hulc_person_responses / hulc_person_private. An under-18 gets
// no contacts row and no number or email of their own; a parent / guardian
// contact, when given, goes to hulc_person_contacts only.
//
// The card stays closed (card_closed) while there is no active consent text:
// the capture must snapshot the wording the person agreed to.
//
// The response is always 201 { ok: true } once the body is valid: also for
// the honeypot, a repeated idempotency key, and the same number on the same
// campus within 10 minutes. No ids, no contact fields.
//
// Timing (#844 review N6, noted, not evened out): a new adult also runs the
// CRM upsert, so a new number answers a little slower than a known one. It
// is a weak signal behind the per-link and per-IP limits; hulc_capture (Data)
// is the place to even it out.
//
// Capture is Data's transactional hulc_capture (483, adopted in the #844
// delta). HULC_CONNECT_CARD_LIVE still stays off until 483 is applied and
// the POPIA consent wording is signed off.

import { z } from "zod";
import { normalizeEmail, normalizePhoneE164 } from "@/lib/phone";
import { clientIp, getRateLimiter, retryAfterSeconds } from "@/lib/rate-limit";
import {
  HULC_CONNECT_FIELDS,
  HULC_GUARDIAN_RELATIONSHIPS,
  HULC_RESPONSES,
  type HulcConnectCardInfo,
  type HulcConnectField,
  type HulcErrorCode,
} from "./contract";
import { hulcConnectCardOpen } from "./flags";
import { hulcCrmContactId } from "./crm";
import { ipBucketIdentity } from "./ip";
import { requiredText, ZERO_WIDTH } from "./text";
import { verifyTurnstile } from "./turnstile";
import { hulcRateKeyHash } from "./rate-key";
import { hulcErrorBody, hulcStatus, mapHulcDbError } from "./http";
import {
  activeConsentText,
  captureKeySeen,
  capturePerson,
  getCampus,
  linkPersonContact,
  readConnectCard,
  resolveConnectLink,
  type Client,
} from "./store";

// Rate limits (#844 review must-fix 3 and C1/C2; Lead's defaults 2 Dec,
// provisional until Jack sets the numbers). The token is resolved FIRST, so
// junk tokens never count against a real link or the global cap. Checks run
// in this order and stop at the first denial, so a denied request is never
// counted against a later bucket (one IP can't burn a link's budget):
//   unknown / closed token   per IP               20 / 10 min  (slows enumeration;
//                                                               only bad-token requests count)
//   valid link               1. per IP + link     200 / 10 min (= the link cap, a loose backstop: campus
//                                                               Wi-Fi / carrier NAT share one IP; Turnstile is
//                                                               the abuse control, Lead 2 Dec)
//                            2. Turnstile         verified before the shared buckets, so a
//                                                 bot can't spend them
//                            3. per link token    200 / 10 min (a full room)
//                            4. global, valid     1000 / 10 min (several nights at once)
// IPv6 clients are keyed on their /64 (ip.ts). A determined attacker with a
// real Turnstile solve can still spend a link's 200: the fallback is the
// host-add path (offline-capable) and a paper form (Jack, D3).
export const HULC_CONNECT_WINDOW_SECONDS = 10 * 60;
export const HULC_CONNECT_BAD_TOKEN_IP_LIMIT = 20;
export const HULC_CONNECT_LINK_LIMIT = 200;
export const HULC_CONNECT_IP_LIMIT = 200;
/**
 * Every public card answer takes at least this long, so a new number and a
 * known one can't be told apart by timing (S2). A code constant, NOT an env
 * variable. 1000 ms (Lead's default, provisional) covers the slowest measured
 * created path (about 700 ms with a slow DB and CRM step in review's mock);
 * re-measure p95 on a preview once one can be deployed. A slower answer is
 * not shortened.
 */
// 1000 ms, a code constant. Also applied to 429 and honeypot answers (Lead: keep
// the floor; a flood holds the function for a second per request, accepted).
export const HULC_CONNECT_RESPONSE_FLOOR_MS = 1000;
export const HULC_CONNECT_GLOBAL_LIMIT = 1000;
export const HULC_CONNECT_MAX_BODY_BYTES = 16 * 1024;

export type ConnectResult =
  | { ok: true }
  | { ok: false; status: number; body: Record<string, unknown>; headers?: Record<string, string> };

type Refusal = Extract<ConnectResult, { ok: false }>;

function refuse(code: HulcErrorCode, extra?: Record<string, unknown>, headers?: Record<string, string>): Refusal {
  return { ok: false, status: hulcStatus(code), body: hulcErrorBody(code, extra), headers };
}

function invalid(fieldErrors: Partial<Record<HulcConnectField, string>>): Refusal {
  return refuse("invalid_input", { fieldErrors });
}

export async function readCappedBody(request: Request): Promise<{ ok: true; value: unknown } | ConnectResult> {
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > HULC_CONNECT_MAX_BODY_BYTES) return invalid({});
  let text: string;
  try {
    text = await request.text();
  } catch {
    return invalid({});
  }
  if (text.length > HULC_CONNECT_MAX_BODY_BYTES || !text.trim()) return invalid({});
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return invalid({});
  }
}

export function honeypotTripped(body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const website = (body as { website?: unknown }).website;
  if (website == null) return false;
  return typeof website === "string" ? website.trim().length > 0 : true;
}

// Zero-width characters: see ./text.ts. Optional fields drop to "absent",
// required ones (first name, school) fail with their field message.
const blank = (value: unknown) => {
  if (value == null) return undefined;
  if (typeof value !== "string") return value;
  const cleaned = value.replace(ZERO_WIDTH, "");
  return cleaned.trim() === "" ? undefined : cleaned;
};
const optionalText = (max: number) => z.preprocess(blank, z.string().trim().max(max).optional());
const phoneField = z.string().trim().min(1).max(40).refine((value) => normalizePhoneE164(value) != null);

const common = {
  token: z.string().trim().min(32).max(64).regex(/^[A-Za-z0-9_-]+$/),
  turnstileToken: z.string().trim().min(1).max(2048),
  idempotencyKey: z.string().uuid().optional(),
  firstName: requiredText(60),
  lastName: optionalText(80),
};

const adultSchema = z.object({
  ...common,
  isAdult: z.literal(true),
  whatsapp: phoneField,
  email: optionalText(320),
  campusId: z.preprocess(blank, z.string().uuid().optional()),
  responses: z.array(z.enum(HULC_RESPONSES)).max(HULC_RESPONSES.length).default([]),
  prayerNeed: optionalText(2000),
  consent: z.literal(true),
});

// PROVISIONAL (Lead correction, 2 Dec; until POPIA sign-off). Jack: "Yes,
// allow a parent or guardian contact for under-18s" — allowed, not required.
// Each of name, WhatsApp and the aware tick is optional. If any of name,
// WhatsApp or relationship is given, a name and a contact method are both
// required. There is no guardian email column on hulc_person_contacts, so
// the contact method is WhatsApp.
const minorSchema = z.object({
  ...common,
  isAdult: z.literal(false),
  school: requiredText(120),
  guardianName: optionalText(80),
  guardianWhatsapp: z.preprocess(blank, z.string().trim().max(40).optional()),
  guardianRelationship: z.preprocess(blank, z.enum(HULC_GUARDIAN_RELATIONSHIPS).optional()),
  // false / omitted = not ticked. Only the literal true records awareness.
  guardianAware: z.preprocess((v) => (v === true ? true : v == null || v === false || v === "" ? undefined : v), z.literal(true).optional()),
});

/**
 * PLACEHOLDER WORDING, PROVISIONAL RULE. Snapshotted on an under-18's
 * capture (consent_given stays false: this records awareness, not consent).
 */
export const HULC_MINOR_GUARDIAN_AWARE_WORDING =
  "[PROVISIONAL PLACEHOLDER, pending POPIA sign-off] Under 18: my parent or guardian knows I am sharing their name and number with HULC so they can be contacted about follow-up.";

const FIELDS = new Set<string>(HULC_CONNECT_FIELDS);

function fieldErrorsFrom(error: z.ZodError): Partial<Record<HulcConnectField, string>> {
  const out: Partial<Record<HulcConnectField, string>> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "");
    if (!FIELDS.has(key) || out[key as HulcConnectField]) continue;
    out[key as HulcConnectField] = MESSAGES[key as HulcConnectField] ?? "Please check this.";
  }
  return out;
}

const MESSAGES: Partial<Record<HulcConnectField, string>> = {
  token: "This card link isn't valid.",
  turnstileToken: "Please try the check again.",
  idempotencyKey: "Please try sending again.",
  isAdult: "Please say if you're 18 or older.",
  firstName: "Please add your first name.",
  lastName: "That surname is too long.",
  whatsapp: "Please check your WhatsApp number.",
  email: "Please check your email address.",
  campusId: "Please pick your campus.",
  responses: "Please check what you ticked.",
  prayerNeed: "Please keep it under 2000 characters.",
  consent: "Please agree so we can follow up.",
  school: "Please add your school or campus.",
  guardianName: "Please add the parent or guardian's name.",
  guardianWhatsapp: "Please add the parent or guardian's WhatsApp number.",
  guardianRelationship: "Please check who this is.",
  guardianAware: "Please tick this box, or leave it unticked.",
};

type Parsed =
  | { kind: "adult"; data: z.infer<typeof adultSchema>; whatsapp: string; email: string | null }
  | { kind: "minor"; data: z.infer<typeof minorSchema>; guardianWhatsapp: string | null };

export function parseConnectBody(body: unknown): { ok: true; value: Parsed } | ConnectResult {
  const raw = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  if (!raw) return invalid({});
  if (raw.isAdult !== true && raw.isAdult !== false) return invalid({ isAdult: MESSAGES.isAdult! });

  if (raw.isAdult === false) {
    const parsed = minorSchema.safeParse(raw);
    if (!parsed.success) return invalid(fieldErrorsFrom(parsed.error));
    const name = parsed.data.guardianName?.trim() || null;
    const rawNumber = parsed.data.guardianWhatsapp?.trim() || "";
    const relationship = parsed.data.guardianRelationship ?? null;
    const anyDetail = Boolean(name || rawNumber || relationship);
    if (!anyDetail) return { ok: true, value: { kind: "minor", data: parsed.data, guardianWhatsapp: null } };
    // A partial guardian contact: name and a WhatsApp number are both needed
    // (no guardian email column to use as the other contact method).
    const fieldErrors: Partial<Record<HulcConnectField, string>> = {};
    if (!name) fieldErrors.guardianName = MESSAGES.guardianName!;
    const guardianWhatsapp = rawNumber ? normalizePhoneE164(rawNumber) : null;
    if (!guardianWhatsapp) fieldErrors.guardianWhatsapp = MESSAGES.guardianWhatsapp!;
    if (Object.keys(fieldErrors).length > 0) return invalid(fieldErrors);
    return { ok: true, value: { kind: "minor", data: parsed.data, guardianWhatsapp } };
  }

  const parsed = adultSchema.safeParse(raw);
  const fieldErrors = parsed.success ? {} : fieldErrorsFrom(parsed.error);
  let email: string | null = null;
  if (!fieldErrors.email && typeof raw.email === "string" && raw.email.trim()) {
    email = normalizeEmail(raw.email);
    if (!email || !(email.split("@")[1] ?? "").includes(".")) fieldErrors.email = MESSAGES.email!;
  }
  if (!parsed.success || Object.keys(fieldErrors).length > 0) return invalid(fieldErrors);
  const whatsapp = normalizePhoneE164(parsed.data.whatsapp);
  if (!whatsapp) return invalid({ whatsapp: MESSAGES.whatsapp! });
  return { ok: true, value: { kind: "adult", data: parsed.data, whatsapp, email } };
}

/** Keys are HMACs (never the raw IP or token in the limiter store). */
async function limit(buckets: ReadonlyArray<readonly [string, number]>): Promise<Refusal | null> {
  const limiter = getRateLimiter();
  for (const [key, max] of buckets) {
    const hit = await limiter.hit(key, { limit: max, windowSeconds: HULC_CONNECT_WINDOW_SECONDS });
    if (!hit.allowed) return refuse("rate_limited", undefined, { "Retry-After": String(retryAfterSeconds(hit)) });
  }
  return null;
}

function adminClient(make: () => Client): Client | null {
  try {
    return make();
  } catch {
    console.error("[hulc] admin client unavailable");
    return null;
  }
}

/**
 * `adminClient` is createAdminClient, passed in by the API route (the only
 * place the service-role client may be imported). Built only after the flag,
 * honeypot, validation and rate limit have passed.
 */
export async function submitHulcConnect(args: {
  body: unknown;
  ip: string;
  adminClient: () => Client;
  now?: number;
}): Promise<ConnectResult> {
  // Flag on AND the Turnstile secret set, else closed (fails closed).
  if (!hulcConnectCardOpen()) return refuse("card_closed");
  if (honeypotTripped(args.body)) return { ok: true };

  const parsed = parseConnectBody(args.body);
  if (!("value" in parsed)) return parsed;
  const value = parsed.value;

  // IPv6 by /64 so rotating low bits can't mint buckets (C2).
  const rateKey = hulcRateKeyHash(ipBucketIdentity(args.ip));
  if (!rateKey) {
    console.error("[hulc] connect rate key missing");
    return refuse("server_error");
  }
  const tokenKey = hulcRateKeyHash(`link:${value.data.token}`);
  if (!tokenKey) return refuse("server_error");

  const admin = adminClient(args.adminClient);
  if (!admin) return refuse("server_error");

  // Token first: a junk or closed token only ever counts against its own IP.
  const link = await resolveConnectLink(admin, value.data.token);
  if (link.error) return refuse(mapHulcDbError(link.error, "connect link"));
  if (!link.data || !link.data.accepting) {
    const slowed = await limit([[`hulc:connect:badtoken:${rateKey}`, HULC_CONNECT_BAD_TOKEN_IP_LIMIT]]);
    return slowed ?? refuse("card_closed");
  }
  // 1. This IP's own bucket first: a denied request is not counted below.
  const ipLimited = await limit([[`hulc:connect:ip:${rateKey}:${tokenKey}`, HULC_CONNECT_IP_LIMIT]]);
  if (ipLimited) return ipLimited;

  // A replay of a key we already saved (double tap, offline retry) is the same
  // 201 no-op: it must come BEFORE Turnstile, because the first try spent the
  // token. It writes nothing and reveals nothing (the key is a client-made UUID).
  if (value.data.idempotencyKey) {
    const seen = await captureKeySeen(admin, value.data.idempotencyKey);
    if (seen.error) return refuse(mapHulcDbError(seen.error, "connect idempotency"));
    if (seen.data) return { ok: true };
  }

  // 2. Bot check before the shared buckets and before any write.
  const human = await verifyTurnstile(value.data.turnstileToken, args.ip);
  if (human === "rejected") return invalid({ turnstileToken: MESSAGES.turnstileToken! });
  if (human !== "ok") return refuse("server_error");

  // 3-4. Shared buckets, only for requests that passed the two checks above.
  const limited = await limit([
    [`hulc:connect:link:${tokenKey}`, HULC_CONNECT_LINK_LIMIT],
    ["hulc:connect:global", HULC_CONNECT_GLOBAL_LIMIT],
  ]);
  if (limited) return limited;

  let campusId = link.data.campus_id;
  // The link's night belongs to the link's campus: an adult who picks another
  // campus is captured there with no night (#844 review N5).
  let nightId = link.data.night_id;
  if (value.kind === "adult" && value.data.campusId && value.data.campusId !== campusId) {
    const campus = await getCampus(admin, value.data.campusId);
    if (campus.error) return refuse(mapHulcDbError(campus.error, "connect campus"));
    if (!campus.data || !campus.data.is_active || campus.data.region_id !== link.data.region_id) {
      return invalid({ campusId: MESSAGES.campusId! });
    }
    campusId = campus.data.id;
    nightId = null;
  }

  const consent = await activeConsentText(admin, "en");
  if (consent.error) return refuse(mapHulcDbError(consent.error, "connect consent"));
  if (!consent.data) return refuse("card_closed");

  // Always send a key, so Data can require one: the client's, else one made
  // here (no offline-replay dedupe in that case, but no failure either).
  const idempotencyKey = value.data.idempotencyKey ?? crypto.randomUUID();

  // No lookup before the capture (Data b7b4446b, Lead's F1/F2): hulc_capture
  // matches the number nationally, decides scope, holds the answers of an
  // out-of-scope or opted-out match and files a reconnect request. The card
  // answers the same 201 { ok: true } whatever it found. (The old 10-minute
  // same-number guard needed a raw lookup and is gone; a double tap with the
  // same idempotencyKey is still a no-op.)
  const responses = value.kind === "adult" ? [...new Set(value.data.responses)] : [];
  const captured = await capturePerson(admin, {
    idempotencyKey,
    source: "connect_card",
    campusId,
    nightId,
    firstName: value.data.firstName,
    lastName: value.data.lastName ?? null,
    isMinor: value.kind === "minor",
    schoolName: value.kind === "minor" ? value.data.school : null,
    whatsappE164: value.kind === "adult" ? value.whatsapp : null,
    email: value.kind === "adult" ? value.email : null,
    guardianName: value.kind === "minor" ? (value.data.guardianName ?? null) : null,
    guardianWhatsappE164: value.kind === "minor" ? value.guardianWhatsapp : null,
    guardianRelationship: value.kind === "minor" ? (value.data.guardianRelationship ?? null) : null,
    // Under-18s answer no questions. Prayer text is kept only when "Need prayer" was ticked.
    responses,
    prayerNeed: value.kind === "adult" && responses.includes("need_prayer") ? (value.data.prayerNeed ?? null) : null,
    // Adults tick consent on the card. An under-18 records the guardian-aware tick
    // (PROVISIONAL, placeholder wording), not consent.
    consent: value.kind === "adult" ? { textId: consent.data.id, wording: consent.data.body } : null,
    awarenessWording: value.kind === "minor" && value.data.guardianAware === true ? HULC_MINOR_GUARDIAN_AWARE_WORDING : null,
    contactId: null,
    noContact: false,
    actorUserId: null,
  });
  if (captured.error) return refuse(mapHulcDbError(captured.error, "connect capture"));
  // CRM row only AFTER the capture succeeded, and only for a person this card
  // just created (adult, in scope, not a match, not a retry): no orphan CRM
  // rows from refused, matched or out-of-scope cards. A failure here keeps the
  // card (the person is saved; the CRM link can be made later).
  if (value.kind === "adult" && captured.data.outcome === "created" && captured.data.person_id) {
    const contactId = await hulcCrmContactId(admin, {
      firstName: value.data.firstName,
      lastName: value.data.lastName ?? null,
      whatsappE164: value.whatsapp,
      email: value.email,
      source: "hulc:connect",
      actorUserId: null,
    });
    if (contactId) {
      const linked = await linkPersonContact(admin, captured.data.person_id, contactId);
      if (linked.error) console.error("[hulc] connect crm link failed", linked.error.code ?? "error");
    }
  }
  // An opted-out person stays opted out: hulc_capture holds the answers and
  // files a reconnect request (captured.data.reconnect_requested); a public
  // card never reopens anyone. Only a captain or national admin clears it,
  // through hulc_reverse_opt_out with a reason. Same 201 { ok: true } always.
  return { ok: true };
}

/**
 * Wait until `floorMs` has passed since `startedAt`, so every outcome of the
 * public card takes at least that long (S2). It only hides differences smaller
 * than the floor; a slower real answer is not shortened or padded further.
 */
export async function padToFloor(startedAt: number, floorMs: number = HULC_CONNECT_RESPONSE_FLOOR_MS): Promise<void> {
  const remaining = floorMs - (Date.now() - startedAt);
  if (remaining > 0) await new Promise<void>((resolve) => setTimeout(resolve, remaining));
}

export function connectClientIp(request: Request): string {
  return clientIp(request);
}

/* ------------------------------------------------------------------ */
/* Card header: GET /api/hulc/connect?token=                           */
/* ------------------------------------------------------------------ */

/**
 * Header reads per IP AND token per 10 min (#847 review M3; Lead 3 Dec, provisional):
 * a venue on one Wi-Fi NAT or a carrier CGNAT scans the same token from one
 * IP, so the cap is high. It is cosmetic data (names only), the junk-token
 * bucket still slows enumeration, and Turnstile guards the submit.
 */
export const HULC_CONNECT_CARD_READ_LIMIT = 600;
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{32,64}$/;

export type ConnectCardResult = { ok: true; card: HulcConnectCardInfo } | Extract<ConnectResult, { ok: false }>;

/**
 * What the public card shows above the form: the campus name and the night's
 * name and date. Nothing else: no ids, counts or people. The card_closed
 * rules are the submit's (flag, Turnstile secret, unknown / revoked token,
 * closed night, inactive campus, no active consent text), all answering the
 * same 404. Like the submit, the token is resolved FIRST (a service-role
 * readConnectCard lookup) before any limiter for an unknown or closed token:
 * the per-IP "bad token" bucket only changes the answer to 429, it does not
 * skip the lookup. Cheap, no data is exposed, and junk tokens never mint
 * rate-limit rows. Left as-is (review nit, 3 Dec). A valid token is then
 * limited per IP + token (600 / 10 min).
 */
export async function readHulcConnectCard(args: { token: unknown; ip: string; adminClient: () => Client }): Promise<ConnectCardResult> {
  if (!hulcConnectCardOpen()) return refuse("card_closed");
  const rateKey = hulcRateKeyHash(ipBucketIdentity(args.ip));
  if (!rateKey) {
    console.error("[hulc] connect rate key missing");
    return refuse("server_error");
  }
  const badToken = [`hulc:connect:badtoken:${rateKey}`, HULC_CONNECT_BAD_TOKEN_IP_LIMIT] as const;
  if (typeof args.token !== "string" || !TOKEN_FORMAT.test(args.token)) return (await limit([badToken])) ?? refuse("card_closed");
  const admin = adminClient(args.adminClient);
  if (!admin) return refuse("server_error");

  const tokenKey = hulcRateKeyHash(`link:${args.token}`);
  if (!tokenKey) return refuse("server_error");

  const card = await readConnectCard(admin, args.token);
  if (card.error) return refuse(mapHulcDbError(card.error, "connect card"));
  if (!card.data || !card.data.accepting) return (await limit([badToken])) ?? refuse("card_closed");
  // A valid, open token: this IP's reads of THIS token.
  const slowed = await limit([[`hulc:connect:cardread:${rateKey}:${tokenKey}`, HULC_CONNECT_CARD_READ_LIMIT]]);
  if (slowed) return slowed;
  // No consent text yet: the submit would be closed, so the header is too.
  const consent = await activeConsentText(admin, "en");
  if (consent.error) return refuse(mapHulcDbError(consent.error, "connect consent"));
  if (!consent.data) return refuse("card_closed");
  return { ok: true, card: { campusName: card.data.campus_name, nightName: card.data.night_name, nightDate: card.data.night_date } };
}
