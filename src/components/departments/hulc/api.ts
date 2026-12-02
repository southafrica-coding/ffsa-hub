/**
 * Typed browser client for exactly the HULC phase 1 endpoints in @/lib/hulc/contract.
 *
 * Same-origin fetch, cookies included, JSON in and out. Every call resolves (never throws) to
 *   { ok: true, data } | { ok: false, code, retryable, fieldKeys?, gaps? }
 * where `code` is one of Backend's HULC_ERROR_CODES or one of ours (offline / network / unknown).
 * Server text (`error`, field messages) is dropped here and never reaches a screen.
 */
import {
  HULC_CONNECT_API,
  HULC_COUNT_KINDS,
  HULC_GAP_KINDS,
  HULC_DEPARTMENT_SLUG,
  hulcApiBase,
  type HulcAddGuestBody,
  type HulcAddGuestResult,
  type HulcAssignBody,
  type HulcAssignResult,
  type HulcCloseResult,
  type HulcContactLogBody,
  type HulcCountKind,
  type HulcCounts,
  type HulcConnectBody,
  type HulcCreateNightBody,
  type HulcExplainGapBody,
  type HulcGapLine,
  type HulcGrant,
  type HulcGrantBody,
  type HulcInbox,
  type HulcInviteResult,
  type HulcNextStepBody,
  type HulcNightDetail,
  type HulcNightGuest,
  type HulcNightStatus,
  type HulcNightSummary,
  type HulcPersonDetail,
  type HulcPersonState,
  type HulcReverseOptOutBody,
  type HulcStageBody,
} from "@/lib/hulc/contract";
import { errorCodeFromResponse, errorCodeFromStatus, fieldKeysFromResponse, type HulcUiCode } from "./errors";

export type ApiFailure = {
  ok: false;
  code: HulcUiCode;
  retryable: boolean;
  /** HTTP status, when there was a response. */
  status?: number;
  /** Keys of the fields the server refused (invalid_input). Values are never kept. */
  fieldKeys?: string[];
  /** gap_unresolved on close: the lines still missing people. */
  gaps?: HulcGapLine[];
};

export type ApiResult<T> = { ok: true; data: T } | ApiFailure;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HulcApiOptions {
  fetch?: FetchLike;
  /** Department slug for the signed-in routes. Always "hulk" in phase 1. */
  slug?: string;
  /** Defaults to navigator.onLine. */
  isOnline?: () => boolean;
}

function browserOnline(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine !== false;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const count = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

/** Only well-formed gap lines survive; anything else is dropped. */
export function cleanGapLines(value: unknown): HulcGapLine[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((line) => {
    if (!isRecord(line)) return [];
    const { kind, counted, added, explained, missing } = line;
    if (!(HULC_GAP_KINDS as readonly unknown[]).includes(kind)) return [];
    if (![counted, added, explained, missing].every(count)) return [];
    return [{ kind, counted, added, explained, missing } as HulcGapLine];
  });
}

function isCounts(value: unknown): value is HulcCounts {
  return isRecord(value) && HULC_COUNT_KINDS.every((kind) => count(value[kind]));
}

/** Pull `data` out of a success body; a body of the wrong shape is a server_error. */
type Unwrap<T> = (body: unknown) => T | undefined;

const field =
  <T>(key: string, check: (value: unknown) => boolean): Unwrap<T> =>
  (body) =>
    isRecord(body) && check(body[key]) ? (body[key] as T) : undefined;

const unwrapNight = field<HulcNightDetail>("night", (v) => isRecord(v) && typeof v.id === "string" && isCounts(v.counts));
const unwrapNightSummary = field<HulcNightSummary>("night", (v) => isRecord(v) && typeof v.id === "string");
const unwrapNights = field<HulcNightSummary[]>("nights", Array.isArray);
const unwrapCounts = field<HulcCounts>("counts", isCounts);
const GUEST_OUTCOMES: readonly unknown[] = ["created", "already_connected", "already_saved"] satisfies HulcAddGuestResult["outcome"][];
/** Only the three contract fields are kept; anything else in the body is dropped. */
const unwrapGuest: Unwrap<HulcAddGuestResult> = (body) => {
  const v = isRecord(body) ? body.guest : undefined;
  if (!isRecord(v) || !GUEST_OUTCOMES.includes(v.outcome) || typeof v.noContact !== "boolean") return undefined;
  const personId = typeof v.personId === "string" ? v.personId : null;
  return { personId, outcome: v.outcome as HulcAddGuestResult["outcome"], noContact: v.noContact };
};
const unwrapGuests = field<HulcNightGuest[]>("guests", Array.isArray);
const unwrapPerson = field<HulcAssignResult>("person", (v) => isRecord(v) && typeof v.id === "string");
const unwrapPersonState = field<HulcPersonState>("person", (v) => isRecord(v) && typeof v.id === "string" && typeof v.stage === "string");
const unwrapPersonDetail = field<HulcPersonDetail>(
  "person",
  (v) => isRecord(v) && typeof v.id === "string" && typeof v.firstName === "string" && typeof v.access === "string"
);
const unwrapContactLog: Unwrap<{ contactLogId: string; person: HulcPersonState | null }> = (body) => {
  if (!isRecord(body) || typeof body.contactLogId !== "string") return undefined;
  return { contactLogId: body.contactLogId, person: unwrapPersonState(body) ?? null };
};
const unwrapGrants = field<HulcGrant[]>("grants", Array.isArray);
const unwrapGrant = field<HulcGrant>("grant", (v) => isRecord(v) && typeof v.id === "string");
const unwrapGrantResult: Unwrap<{ grant: HulcGrant; invite: HulcInviteResult }> = (body) => {
  const grant = unwrapGrant(body);
  if (!grant || !isRecord(body) || !isRecord(body.invite)) return undefined;
  const { createdAccount, emailSent, suppressed } = body.invite;
  if (![createdAccount, emailSent, suppressed].every((b) => typeof b === "boolean")) return undefined;
  return { grant, invite: { createdAccount, emailSent, suppressed } as HulcInviteResult };
};
const unwrapInbox: Unwrap<HulcInbox> = (body) =>
  isRecord(body) && Array.isArray(body.people) && Array.isArray(body.owners) && isRecord(body.viewer)
    ? (body as unknown as HulcInbox)
    : undefined;
const unwrapClose: Unwrap<{ night: HulcNightDetail; closed: HulcCloseResult }> = (body) => {
  const night = unwrapNight(body);
  if (!night || !isRecord(body) || !isRecord(body.closed)) return undefined;
  const { peopleAdded, withOwner, waitingForOwner } = body.closed;
  if (![peopleAdded, withOwner, waitingForOwner].every(count)) return undefined;
  return { night, closed: { peopleAdded, withOwner, waitingForOwner } as HulcCloseResult };
};
const unwrapOk: Unwrap<{ ok: true }> = (body) => (isRecord(body) && body.ok === true ? { ok: true } : undefined);

function retryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

async function readBody(response: Response): Promise<unknown> {
  try {
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

export function createHulcApi(options: HulcApiOptions = {}) {
  const doFetch: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const isOnline = options.isOnline ?? browserOnline;
  const base = hulcApiBase(options.slug ?? HULC_DEPARTMENT_SLUG);

  async function call<T>(method: "GET" | "POST", path: string, unwrap: Unwrap<T>, body?: unknown): Promise<ApiResult<T>> {
    let response: Response;
    try {
      response = await doFetch(path, {
        method,
        credentials: "include",
        cache: "no-store",
        headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      return { ok: false, code: isOnline() ? "network" : "offline", retryable: true };
    }

    const parsed = await readBody(response);
    if (response.ok) {
      const data = unwrap(parsed);
      if (data === undefined) return { ok: false, code: "server_error", retryable: true, status: response.status };
      return { ok: true, data };
    }

    let code = errorCodeFromResponse(parsed);
    if (code === "unknown") code = errorCodeFromStatus(response.status);
    // busy (409 after the server's own retry): nothing was saved, so trying again is safe.
    const retryable = retryableStatus(response.status) || code === "busy";
    const failure: ApiFailure = { ok: false, code, retryable, status: response.status };
    const fieldKeys = fieldKeysFromResponse(parsed);
    if (fieldKeys.length > 0) failure.fieldKeys = fieldKeys;
    if (code === "gap_unresolved" && isRecord(parsed)) failure.gaps = cleanGapLines(parsed.gaps);
    return failure;
  }

  const night = (nightId: string) => `${base}/nights/${encodeURIComponent(nightId)}`;
  const person = (personId: string) => `${base}/people/${encodeURIComponent(personId)}`;

  return {
    /**
     * Public connect card. 201 { ok: true } (also for a repeat idempotency key).
     */
    connect: (body: HulcConnectBody) => call("POST", HULC_CONNECT_API, unwrapOk, body),

    listNights: (query: { status?: HulcNightStatus; campusId?: string } = {}) => {
      const params = new URLSearchParams();
      if (query.status) params.set("status", query.status);
      if (query.campusId) params.set("campusId", query.campusId);
      const qs = params.toString();
      return call("GET", `${base}/nights${qs ? `?${qs}` : ""}`, unwrapNights);
    },
    createNight: (body: HulcCreateNightBody) => call("POST", `${base}/nights`, unwrapNightSummary, body),
    getNight: (nightId: string) => call("GET", night(nightId), unwrapNight),
    /** Absolute value (idempotent). Only the outbox uses it, to replay the number the screen showed. */
    setCount: (nightId: string, body: { kind: HulcCountKind; value: number }) =>
      call("POST", `${night(nightId)}/counts`, unwrapCounts, { kind: body.kind, value: body.value }),
    /** Tap-to-add (atomic, NOT idempotent). Live taps only; never replayed. */
    bumpCount: (nightId: string, body: { kind: HulcCountKind; delta: number }) =>
      call("POST", `${night(nightId)}/counts`, unwrapCounts, { kind: body.kind, delta: body.delta }),
    listGuests: (nightId: string) => call("GET", `${night(nightId)}/guests`, unwrapGuests),
    addGuest: (nightId: string, body: HulcAddGuestBody) => call("POST", `${night(nightId)}/guests`, unwrapGuest, body),
    explainGap: (nightId: string, body: HulcExplainGapBody) => call("POST", `${night(nightId)}/gaps`, unwrapNight, body),
    closeNight: (nightId: string) => call("POST", `${night(nightId)}/close`, unwrapClose, {}),

    getInbox: (campusId?: string | null) =>
      call("GET", `${base}/inbox${campusId ? `?campusId=${encodeURIComponent(campusId)}` : ""}`, unwrapInbox),
    assign: (personId: string, body: HulcAssignBody) => call("POST", `${person(personId)}/assign`, unwrapPerson, body),

    getPerson: (personId: string) => call("GET", person(personId), unwrapPersonDetail),
    setStage: (personId: string, body: HulcStageBody) => call("POST", `${person(personId)}/stage`, unwrapPersonState, body),
    setNextStep: (personId: string, body: HulcNextStepBody) =>
      call("POST", `${person(personId)}/next-step`, unwrapPersonState, body),
    logContact: (personId: string, body: HulcContactLogBody) =>
      call("POST", `${person(personId)}/contact-log`, unwrapContactLog, body),
    reverseOptOut: (personId: string, body: HulcReverseOptOutBody) =>
      call("POST", `${person(personId)}/reverse-opt-out`, unwrapPersonState, body),

    listGrants: (campusId: string) => call("GET", `${base}/roles?campusId=${encodeURIComponent(campusId)}`, unwrapGrants),
    grantRole: (body: HulcGrantBody) => call("POST", `${base}/roles`, unwrapGrantResult, body),
    revokeRole: (roleId: string) => call("POST", `${base}/roles/${encodeURIComponent(roleId)}/revoke`, unwrapGrant, {}),
  };
}

export type HulcApi = ReturnType<typeof createHulcApi>;
