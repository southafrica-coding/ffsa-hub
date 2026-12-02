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
  HULC_RESPONSES,
  HULC_ROLES,
  HULC_SIDE_STATES,
  HULC_STAGES,
  hulcApiBase,
  type HulcAddGuestBody,
  type HulcAddGuestResult,
  type HulcAssignBody,
  type HulcAssignResult,
  type HulcCampusOption,
  type HulcCaptureSource,
  type HulcCloseResult,
  type HulcConnectCardInfo,
  type HulcConnectLink,
  type HulcContactLogBody,
  type HulcCountBody,
  type HulcCountKind,
  type HulcCounts,
  type HulcConnectBody,
  type HulcCreateNightBody,
  type HulcExplainGapBody,
  type HulcGapLine,
  type HulcGrant,
  type HulcGrantBody,
  type HulcHeldCapture,
  type HulcInbox,
  type HulcMyPerson,
  type HulcNextStepBody,
  type HulcNightDetail,
  type HulcNightGuest,
  type HulcNightStatus,
  type HulcNightSummary,
  type HulcNightTypeOption,
  type HulcPersonDetail,
  type HulcPersonState,
  type HulcReasonBody,
  type HulcReconnectRequest,
  type HulcResponse,
  type HulcReverseOptOutBody,
  type HulcRole,
  type HulcSideState,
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
  /**
   * A 403 here is about this one action (a captain-only list, a rotate, a confirm), not the
   * viewer's HULC role, so it never counts as access lost.
   */
  scoped?: true;
};

export type ApiResult<T> = { ok: true; data: T } | ApiFailure;

/** POST nights/:id/counts, the delta form (the contract's own type: delta + optional idempotencyKey). Never {kind, value}. */
export type HulcCountDeltaBody = Extract<HulcCountBody, { delta: number }>;

/**
 * The exact JSON body for POST /counts. A live tap is {kind, delta} with no key field at all
 * (never `idempotencyKey: null` or undefined, which a loose serialiser could emit). A sealed
 * offline batch adds the key. Never a `value`.
 */
export function hulcCountBody(kind: HulcCountKind, delta: number, idempotencyKey?: string | null): HulcCountDeltaBody {
  if (typeof idempotencyKey === "string" && idempotencyKey.length > 0) return { kind, delta, idempotencyKey };
  return { kind, delta };
}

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

/**
 * Only well-formed gap lines survive; anything else is dropped. Hosts get counted, explained and
 * missing only; `added` (captains / national / FFSA admins) is kept only when the server sent a
 * valid one, and is never made up.
 */
export function cleanGapLines(value: unknown): HulcGapLine[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((line) => {
    if (!isRecord(line)) return [];
    const { kind, counted, added, explained, missing } = line;
    if (!(HULC_GAP_KINDS as readonly unknown[]).includes(kind)) return [];
    if (![counted, explained, missing].every(count)) return [];
    const clean = { kind, counted, explained, missing } as HulcGapLine;
    if (count(added)) clean.added = added;
    return [clean];
  });
}

/** A night detail with its gap lines cleaned (hosts' lines have no `added`). */
function withCleanGaps(night: HulcNightDetail): HulcNightDetail {
  return { ...night, gaps: cleanGapLines((night as { gaps?: unknown }).gaps) };
}

function isCounts(value: unknown): value is HulcCounts {
  return isRecord(value) && HULC_COUNT_KINDS.every((kind) => count(value[kind]));
}

/** Pull `data` out of a success body; a body of the wrong shape is a server_error. */
type Unwrap<T> = (body: unknown, status?: number) => T | undefined;

const field =
  <T>(key: string, check: (value: unknown) => boolean): Unwrap<T> =>
  (body) =>
    isRecord(body) && check(body[key]) ? (body[key] as T) : undefined;

const unwrapNightRaw = field<HulcNightDetail>("night", (v) => isRecord(v) && typeof v.id === "string" && isCounts(v.counts));
const unwrapNight: Unwrap<HulcNightDetail> = (body) => {
  const night = unwrapNightRaw(body);
  return night ? withCleanGaps(night) : undefined;
};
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
const isSource = (value: unknown): value is HulcCaptureSource => GUEST_SOURCES.includes(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const textOrNull = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

/**
 * Guest rows: one per capture, keyed by captureId, with the first name exactly as the server
 * sends it, for every role. A campus captain may see a real name on a connect_card row; hosts
 * may still receive the placeholder "Card guest". The UI never overrides firstName (including
 * never forcing "Card guest" because source is connect_card). Only the four contract fields
 * are kept; anything else in a row (an old personId or stage) is dropped. Bad rows are dropped.
 */
const unwrapGuests: Unwrap<HulcNightGuest[]> = (body) => {
  const list = isRecord(body) ? body.guests : undefined;
  if (!Array.isArray(list)) return undefined;
  return list.flatMap((g): HulcNightGuest[] => {
    if (!isRecord(g) || !isText(g.captureId) || typeof g.firstName !== "string" || typeof g.capturedAt !== "string") return [];
    if (!isSource(g.source)) return [];
    return [{ captureId: g.captureId, firstName: g.firstName, source: g.source, capturedAt: g.capturedAt }];
  });
};

/** The public card header: names only. */
const unwrapCardInfo: Unwrap<HulcConnectCardInfo> = (body) => {
  if (!isRecord(body) || !isText(body.campusName)) return undefined;
  return { campusName: body.campusName, nightName: textOrNull(body.nightName), nightDate: textOrNull(body.nightDate) };
};

const ROLE_SET: readonly unknown[] = HULC_ROLES;
const unwrapCampuses: Unwrap<HulcCampusOption[]> = (body) => {
  const list = isRecord(body) ? body.campuses : undefined;
  if (!Array.isArray(list)) return undefined;
  return list.flatMap((c): HulcCampusOption[] => {
    if (!isRecord(c) || !isText(c.id) || !isText(c.name) || !isRecord(c.can)) return [];
    const can = c.can;
    const roles = Array.isArray(c.roles) ? (c.roles.filter((r) => ROLE_SET.includes(r)) as HulcRole[]) : [];
    return [
      {
        id: c.id,
        name: c.name,
        regionId: typeof c.regionId === "string" ? c.regionId : "",
        city: textOrNull(c.city),
        roles,
        can: { inbox: can.inbox === true, createNight: can.createNight === true, assign: can.assign === true, manageTeam: can.manageTeam === true },
      },
    ];
  });
};

const unwrapNightTypes: Unwrap<HulcNightTypeOption[]> = (body) => {
  const list = isRecord(body) ? body.nightTypes : undefined;
  if (!Array.isArray(list)) return undefined;
  return list.flatMap((t): HulcNightTypeOption[] =>
    isRecord(t) && isText(t.id) && isText(t.name)
      ? [{ id: t.id, slug: typeof t.slug === "string" ? t.slug : "", name: t.name, countsResponses: t.countsResponses === true }]
      : []
  );
};

/** A link is only kept if its url is http(s): it is drawn as a QR, so nothing else may get in. */
function cleanLink(v: unknown): HulcConnectLink | null | undefined {
  if (v === null) return null;
  if (!isRecord(v) || !isText(v.token) || !isText(v.url) || !/^https?:\/\//i.test(v.url)) return undefined;
  return {
    nightId: typeof v.nightId === "string" ? v.nightId : "",
    campusId: typeof v.campusId === "string" ? v.campusId : "",
    token: v.token,
    path: typeof v.path === "string" ? v.path : "",
    url: v.url,
    createdAt: typeof v.createdAt === "string" ? v.createdAt : "",
  };
}
const unwrapLinkOrNull: Unwrap<HulcConnectLink | null> = (body) => (isRecord(body) ? cleanLink(body.link) : undefined);
const unwrapLink: Unwrap<HulcConnectLink> = (body) => {
  const link = isRecord(body) ? cleanLink(body.link) : undefined;
  return link ?? undefined;
};

const STAGE_SET: readonly unknown[] = HULC_STAGES;
const SIDE_SET: readonly unknown[] = HULC_SIDE_STATES;
const unwrapMyPeople: Unwrap<HulcMyPerson[]> = (body) => {
  const list = isRecord(body) ? body.people : undefined;
  if (!Array.isArray(list)) return undefined;
  return list.flatMap((p): HulcMyPerson[] => {
    if (!isRecord(p) || !isText(p.id) || typeof p.displayName !== "string" || !STAGE_SET.includes(p.stage)) return [];
    return [
      {
        id: p.id,
        campusId: typeof p.campusId === "string" ? p.campusId : "",
        displayName: p.displayName,
        stage: p.stage as HulcStage,
        sideState: SIDE_SET.includes(p.sideState) ? (p.sideState as HulcSideState) : null,
        source: isSource(p.source) ? p.source : "connect_card",
        summary: typeof p.summary === "string" ? p.summary : "",
        isMinor: p.isMinor === true,
        createdAt: typeof p.createdAt === "string" ? p.createdAt : "",
        ownerAssignedAt: textOrNull(p.ownerAssignedAt),
        nextStep: textOrNull(p.nextStep),
        nextStepAt: textOrNull(p.nextStepAt),
      },
    ];
  });
};

const RESPONSE_SET: readonly unknown[] = HULC_RESPONSES;
const unwrapHeld: Unwrap<HulcHeldCapture[]> = (body) => {
  const list = isRecord(body) ? body.held : undefined;
  if (!Array.isArray(list)) return undefined;
  return list.flatMap((h): HulcHeldCapture[] => {
    if (!isRecord(h) || !isText(h.captureId) || typeof h.firstName !== "string" || !isSource(h.source)) return [];
    return [
      {
        captureId: h.captureId,
        source: h.source,
        capturedAt: typeof h.capturedAt === "string" ? h.capturedAt : "",
        firstName: h.firstName,
        lastName: textOrNull(h.lastName),
        email: textOrNull(h.email),
        responses: Array.isArray(h.responses) ? (h.responses.filter((r) => RESPONSE_SET.includes(r)) as HulcResponse[]) : [],
        prayerNeed: textOrNull(h.prayerNeed),
        appliedAt: textOrNull(h.appliedAt),
      },
    ];
  });
};

const unwrapFlag =
  (key: "confirmed" | "attached"): Unwrap<true> =>
  (body) =>
    isRecord(body) && body[key] === true ? true : undefined;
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
 * POST roles: every 2xx (201 a new grant, 200 already held) means "invited", whatever else is
 * in the body (no grant or invite object is read, so nothing can say whether the account
 * existed or an email went out).
 */
// 201 a new grant (created=true); 200 already held. The JSON body is not read (no grant/invite leak).
const unwrapInvited: Unwrap<{ created: boolean }> = (_body, status) => {
  if (status !== 200 && status !== 201) return undefined;
  return { created: status === 201 };
};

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
  // Hosts get { capturesAdded } only (peopleAdded is omitted). Captains / covering national
  // admins / FFSA admins get { peopleAdded, withOwner, waitingForOwner }. Each is kept only
  // when the server sent it: an owner split is never made up, and a missing peopleAdded is
  // never read as 0 for a host.
  const { peopleAdded, capturesAdded, withOwner, waitingForOwner } = body.closed;
  const closed: HulcCloseResult = {};
  if (count(peopleAdded)) closed.peopleAdded = peopleAdded;
  if (count(capturesAdded)) closed.capturesAdded = capturesAdded;
  if (count(withOwner)) closed.withOwner = withOwner;
  if (count(waitingForOwner)) closed.waitingForOwner = waitingForOwner;
  if (closed.peopleAdded === undefined && closed.capturesAdded === undefined) return undefined;
  return { night, closed };
};
const unwrapOk: Unwrap<{ ok: true }> = (body) => (isRecord(body) && body.ok === true ? { ok: true } : undefined);

function retryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/**
 * The viewer has lost HULC access: any 401, or a 403 whose code is forbidden or
 * not_authenticated. Other 403 codes (cannot_grant_self, agreement_required) are ordinary
 * refusals, and so is a 403 that names a field (host add: fieldErrors.whatsapp) or comes from
 * a scoped action (held captures, rotate, confirm, attach, unassign).
 */
export function isAccessLost(result: {
  ok: boolean;
  status?: number;
  code?: HulcUiCode;
  fieldKeys?: readonly string[];
  scoped?: boolean;
}): boolean {
  if (result.ok) return false;
  if (result.status === 401) return true;
  if (result.status !== 403 || result.scoped) return false;
  if (result.fieldKeys && result.fieldKeys.length > 0) return false;
  return result.code === "forbidden" || result.code === "not_authenticated";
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

  async function call<T>(
    method: "GET" | "POST",
    path: string,
    unwrap: Unwrap<T>,
    body?: unknown,
    { scoped = false }: { scoped?: boolean } = {}
  ): Promise<ApiResult<T>> {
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
      const data = unwrap(parsed, response.status);
      if (data === undefined) return { ok: false, code: "server_error", retryable: true, status: response.status };
      return { ok: true, data };
    }

    let code = errorCodeFromResponse(parsed);
    if (code === "unknown") code = errorCodeFromStatus(response.status);
    // busy (409 after the server's own retry): nothing was saved, so trying again is safe.
    const retryable = retryableStatus(response.status) || code === "busy";
    const failure: ApiFailure = { ok: false, code, retryable, status: response.status };
    if (scoped) failure.scoped = true;
    const fieldKeys = fieldKeysFromResponse(parsed);
    if (fieldKeys.length > 0) failure.fieldKeys = fieldKeys;
    if (code === "gap_unresolved" && isRecord(parsed)) failure.gaps = cleanGapLines(parsed.gaps);
    if (accessLost && !path.startsWith(HULC_CONNECT_API) && isAccessLost(failure)) accessLost();
    return failure;
  }

  const night = (nightId: string) => `${base}/nights/${encodeURIComponent(nightId)}`;
  const person = (personId: string) => `${base}/people/${encodeURIComponent(personId)}`;

  return {
    /**
     * Public connect card. 201 { ok: true }, at least 400 ms by design. Each NEW submit carries
     * a fresh Turnstile token and a fresh idempotencyKey; an offline replay (card-outbox.ts)
     * resends the same body with the same key, which the server answers 201 if it was saved.
     */
    connect: (body: HulcConnectBody) => call("POST", HULC_CONNECT_API, unwrapOk, body),
    /**
     * Public card header: { campusName, nightName, nightDate }. The token goes in the query of
     * this one no-store fetch only; it is never logged or kept.
     */
    connectInfo: (token: string) => call("GET", `${HULC_CONNECT_API}?token=${encodeURIComponent(token)}`, unwrapCardInfo),

    /** The caller's campuses, with what they can do on each. Never agreement-gated. */
    listCampuses: () => call("GET", `${base}/campuses`, unwrapCampuses),
    /** Night types for "Set up a night". Never agreement-gated. */
    listNightTypes: () => call("GET", `${base}/night-types`, unwrapNightTypes),
    /** Core team "my people": owner = me. */
    listMyPeople: () => call("GET", `${base}/my-people`, unwrapMyPeople),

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
     * (outbox) adds its idempotencyKey, so a retry is a no-op. Either way the answer is the
     * night's CURRENT counts (also on a replay): show what comes back, never the sent total.
     * No absolute values are ever sent.
     */
    bumpCount: (nightId: string, body: HulcCountDeltaBody) =>
      call(
        "POST",
        `${night(nightId)}/counts`,
        unwrapCounts,
        hulcCountBody(body.kind, body.delta, body.idempotencyKey)
      ),
    listGuests: (nightId: string) => call("GET", `${night(nightId)}/guests`, unwrapGuests),
    addGuest: (nightId: string, body: HulcAddGuestBody) => call("POST", `${night(nightId)}/guests`, unwrapGuest, body),
    explainGap: (nightId: string, body: HulcExplainGapBody) => call("POST", `${night(nightId)}/gaps`, unwrapNight, body),
    closeNight: (nightId: string) => call("POST", `${night(nightId)}/close`, unwrapClose, {}),
    /**
     * The night's QR link. The token in it is the credential: kept in component state only,
     * never logged, stored or cached.
     */
    getConnectLink: (nightId: string) => call("GET", `${night(nightId)}/connect-link`, unwrapLinkOrNull),
    /** No body: make the link if there is none. { rotate: true }: captains / national / FFSA admins only. */
    createConnectLink: (nightId: string, { rotate = false }: { rotate?: boolean } = {}) =>
      call("POST", `${night(nightId)}/connect-link`, unwrapLink, rotate ? { rotate: true } : undefined, { scoped: true }),
    /** Captain of the night's campus / national / FFSA admin only; 403 for everyone else (scoped). */
    listHeldCaptures: (nightId: string) => call("GET", `${night(nightId)}/held-captures`, unwrapHeld, undefined, { scoped: true }),
    attachHeldCapture: (nightId: string, captureId: string, body: HulcReasonBody) =>
      call("POST", `${night(nightId)}/held-captures/${encodeURIComponent(captureId)}/attach`, unwrapFlag("attached"), body, {
        scoped: true,
      }),

    getInbox: (campusId?: string | null) =>
      call("GET", `${base}/inbox${campusId ? `?campusId=${encodeURIComponent(campusId)}` : ""}`, unwrapInbox),
    assign: (personId: string, body: HulcAssignBody) => call("POST", `${person(personId)}/assign`, unwrapPerson, body),
    /** Back to the inbox: captain / national / FFSA admin, or the current owner. */
    unassign: (personId: string) => call("POST", `${person(personId)}/unassign`, unwrapPerson, {}, { scoped: true }),
    /** requestId = inbox.reconnectRequests[].id. Reason required. */
    confirmReconnect: (requestId: string, body: HulcReasonBody) =>
      call("POST", `${base}/reconnect-requests/${encodeURIComponent(requestId)}/confirm`, unwrapFlag("confirmed"), body, {
        scoped: true,
      }),

    getPerson: (personId: string) => call("GET", person(personId), unwrapPersonDetail),
    setStage: (personId: string, body: HulcStageBody) => call("POST", `${person(personId)}/stage`, unwrapPersonState, body),
    setNextStep: (personId: string, body: HulcNextStepBody) =>
      call("POST", `${person(personId)}/next-step`, unwrapPersonState, body),
    logContact: (personId: string, body: HulcContactLogBody) =>
      call("POST", `${person(personId)}/contact-log`, unwrapContactLog, body),
    reverseOptOut: (personId: string, body: HulcReverseOptOutBody) =>
      call("POST", `${person(personId)}/reverse-opt-out`, unwrapPersonState, body),

    listGrants: (campusId: string) => call("GET", `${base}/roles?campusId=${encodeURIComponent(campusId)}`, unwrapGrants),
    /** 201 created=true (new grant); 200 created=false (already held). Refresh the list with listGrants. */
    grantRole: (body: HulcGrantBody) => call("POST", `${base}/roles`, unwrapInvited, body),
    revokeRole: (roleId: string) => call("POST", `${base}/roles/${encodeURIComponent(roleId)}/revoke`, unwrapGrant, {}),
  };
}

export type HulcApi = ReturnType<typeof createHulcApi>;
