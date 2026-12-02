/**
 * Typed browser client for exactly the HULC phase 1 endpoints in @/lib/hulc/contract.
 *
 * Same-origin fetch, cookies included, JSON in and out. Every call resolves (never throws) to
 *   { ok: true, data } | { ok: false, code, retryable, fieldKeys?, gaps? }
 * where `code` is one of Backend's HULC_ERROR_CODES or one of ours (offline / network / unknown).
 * Server text (`error`, field messages) is dropped here and never reaches a screen.
 */
import {
  HULC_CAPTURE_SOURCES,
  HULC_CONNECT_API,
  HULC_COUNT_KINDS,
  HULC_GAP_KINDS,
  HULC_DEPARTMENT_SLUG,
  HULC_STAGES,
  hulcApiBase,
  type HulcAddGuestBody,
  type HulcAddGuestResult,
  type HulcAssignBody,
  type HulcAssignResult,
  type HulcCaptureSource,
  type HulcCloseResult,
  type HulcContactLogBody,
  type HulcCountBody,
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
  type HulcReconnectRequest,
  type HulcReverseOptOutBody,
  type HulcStage,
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

/**
 * POST nights/:id/counts, the delta form, extended with an optional idempotencyKey.
 * Depends on Backend delta 3; until the route accepts it the field is ignored by the server;
 * do not edit contract.ts.
 */
export type HulcCountDeltaBody = Extract<HulcCountBody, { delta: number }> & { idempotencyKey?: string };

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HulcApiOptions {
  fetch?: FetchLike;
  /** Department slug for the signed-in routes. Always "hulk" in phase 1. */
  slug?: string;
  /** Defaults to navigator.onLine. */
  isOnline?: () => boolean;
  /**
   * Called once when a signed-in call answers 401, or 403 forbidden / not_authenticated
   * (see isAccessLost). Never for the public connect card.
   */
  onAccessLost?: () => void;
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
/**
 * One outcome only: "saved" (the same answer whether HULC knew the guest or not). Only the
 * two contract fields are kept; anything else in the body is dropped.
 */
const unwrapGuest: Unwrap<HulcAddGuestResult> = (body) => {
  const v = isRecord(body) ? body.guest : undefined;
  if (!isRecord(v) || v.outcome !== "saved" || typeof v.noContact !== "boolean") return undefined;
  return { outcome: "saved", noContact: v.noContact };
};
const GUEST_SOURCES: readonly unknown[] = HULC_CAPTURE_SOURCES;
/** Guest rows: personId and stage may be null (a match the host can't see). Bad rows are dropped. */
const unwrapGuests: Unwrap<HulcNightGuest[]> = (body) => {
  const list = isRecord(body) ? body.guests : undefined;
  if (!Array.isArray(list)) return undefined;
  return list.flatMap((g): HulcNightGuest[] => {
    if (!isRecord(g) || typeof g.firstName !== "string" || typeof g.capturedAt !== "string") return [];
    if (!GUEST_SOURCES.includes(g.source)) return [];
    const personId = typeof g.personId === "string" && g.personId ? g.personId : null;
    const stage = (HULC_STAGES as readonly unknown[]).includes(g.stage) ? (g.stage as HulcStage) : null;
    return [{ personId, firstName: g.firstName, stage, source: g.source as HulcCaptureSource, capturedAt: g.capturedAt }];
  });
};
const unwrapPerson = field<HulcAssignResult>("person", (v) => isRecord(v) && typeof v.id === "string");
const unwrapPersonState = field<HulcPersonState>("person", (v) => isRecord(v) && typeof v.id === "string" && typeof v.stage === "string");
/** whatsappLink is left out for no_contact people: it becomes null, so the screen shows no button. */
const unwrapPersonDetail: Unwrap<HulcPersonDetail> = (body) => {
  const v = isRecord(body) ? body.person : undefined;
  if (!isRecord(v) || typeof v.id !== "string" || typeof v.firstName !== "string" || typeof v.access !== "string") return undefined;
  const detail = v as unknown as HulcPersonDetail;
  const link = typeof v.whatsappLink === "string" && v.whatsappLink ? v.whatsappLink : null;
  return { ...detail, whatsappLink: link };
};
const unwrapContactLog: Unwrap<{ contactLogId: string; person: HulcPersonState | null }> = (body) => {
  if (!isRecord(body) || typeof body.contactLogId !== "string") return undefined;
  return { contactLogId: body.contactLogId, person: unwrapPersonState(body) ?? null };
};
const unwrapGrants = field<HulcGrant[]>("grants", Array.isArray);
const unwrapGrant = field<HulcGrant>("grant", (v) => isRecord(v) && typeof v.id === "string");
/**
 * POST roles: every 2xx means "invited", whatever else is in the body (no grant or invite
 * object is read, so nothing can say whether the account existed or an email went out).
 */
const unwrapInvited: Unwrap<HulcInviteResult> = () => ({ status: "invited" });

/** Reconnect requests: well-formed rows only. Missing (an older server) is []. */
function cleanReconnectRequests(value: unknown): HulcReconnectRequest[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((r): HulcReconnectRequest[] => {
    if (!isRecord(r)) return [];
    const { id, personId, displayName, requestedAt } = r;
    if (typeof id !== "string" || typeof personId !== "string" || typeof displayName !== "string" || typeof requestedAt !== "string") {
      return [];
    }
    return [{ id, personId, displayName, requestedAt }];
  });
}

const unwrapInbox: Unwrap<HulcInbox> = (body) => {
  if (!isRecord(body) || !Array.isArray(body.people) || !Array.isArray(body.owners) || !isRecord(body.viewer)) return undefined;
  const inbox = body as unknown as HulcInbox;
  return { ...inbox, reconnectRequests: cleanReconnectRequests(body.reconnectRequests) };
};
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

/**
 * The viewer has lost HULC access: any 401, or a 403 whose code is forbidden or
 * not_authenticated. Other 403 codes (cannot_grant_self) are ordinary refusals.
 * Note: a captain-only action answered "forbidden" for core team counts too.
 */
export function isAccessLost(result: { ok: boolean; status?: number; code?: HulcUiCode }): boolean {
  if (result.ok) return false;
  if (result.status === 401) return true;
  return result.status === 403 && (result.code === "forbidden" || result.code === "not_authenticated");
}

/** Calls `onLost` at most once, however many calls fail. */
function once(onLost: (() => void) | undefined): (() => void) | undefined {
  if (!onLost) return undefined;
  let fired = false;
  return () => {
    if (fired) return;
    fired = true;
    try {
      onLost();
    } catch {
      // A failing callback must not break the call that noticed.
    }
  };
}

/**
 * Wraps every method of an API object (real or a test fake) so a result that means "access
 * lost" calls `onLost`, once. Results pass through unchanged.
 */
export function withAccessLost<A extends object>(api: A, onLost: () => void): A {
  const fire = once(onLost)!;
  const wrapped: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(api)) {
    if (typeof value !== "function") {
      wrapped[key] = value;
      continue;
    }
    wrapped[key] = async (...args: unknown[]) => {
      const result: unknown = await (value as (...a: unknown[]) => unknown).apply(api, args);
      if (isRecord(result) && result.ok === false && isAccessLost(result as ApiFailure)) fire();
      return result;
    };
  }
  return wrapped as A;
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
  const accessLost = once(options.onAccessLost);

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
    if (accessLost && path !== HULC_CONNECT_API && isAccessLost(failure)) accessLost();
    return failure;
  }

  const night = (nightId: string) => `${base}/nights/${encodeURIComponent(nightId)}`;
  const person = (personId: string) => `${base}/people/${encodeURIComponent(personId)}`;

  return {
    /**
     * Public connect card. 201 { ok: true }. Needs a fresh Turnstile token every time; the
     * card sends no idempotencyKey (it is never replayed).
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
    /**
     * Tap-to-add (atomic). A live tap sends {kind, delta} with NO key. A sealed offline batch
     * (outbox) adds its idempotencyKey, so a retry is a no-op that returns the first result.
     * No absolute values are ever sent.
     */
    bumpCount: (nightId: string, body: HulcCountDeltaBody) =>
      call(
        "POST",
        `${night(nightId)}/counts`,
        unwrapCounts,
        body.idempotencyKey ? { kind: body.kind, delta: body.delta, idempotencyKey: body.idempotencyKey } : { kind: body.kind, delta: body.delta }
      ),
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
    /** Always { status: "invited" } on success; refresh the list with listGrants. */
    grantRole: (body: HulcGrantBody) => call("POST", `${base}/roles`, unwrapInvited, body),
    revokeRole: (roleId: string) => call("POST", `${base}/roles/${encodeURIComponent(roleId)}/revoke`, unwrapGrant, {}),
  };
}

export type HulcApi = ReturnType<typeof createHulcApi>;
