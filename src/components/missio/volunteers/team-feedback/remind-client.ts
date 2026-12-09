/**
 * Client for Backend's remind endpoint (CONTRACT.md, #834). Pastor-only in the Hub UI.
 *
 *   POST /api/missio/sunday-feedback/remind  { serviceDate: "YYYY-MM-DD", team: "<team key>" }
 *   200 { team, remindedAt, nextAllowedAt, channels: ("email" | "notification")[], skipped?: [{channel, reason}] }
 *   skipped always lists whatsapp/template_not_suitable (never shown); the other reasons get a quiet line.
 *   errors are { error: code } only (429 cooldown also carries nextAllowedAt).
 *
 * Server text is never passed on: callers get a code and map it to our copy.
 * A 404 or 405 without a known code means the route is not deployed yet.
 */
export const REMIND_PATH = "/api/missio/sunday-feedback/remind";

export const REMIND_CHANNELS = ["email", "notification"] as const;
export type RemindChannel = (typeof REMIND_CHANNELS)[number];

export const REMIND_ERROR_CODES = [
  "unauthenticated",
  "forbidden",
  "invalid_request",
  "not_enabled",
  "no_lead",
  "already_submitted",
  "cooldown",
  "channel_unavailable",
  "server_error",
] as const;
export type RemindServerCode = (typeof REMIND_ERROR_CODES)[number];
/** Ours, not the server's: the route is missing, or the request never got an answer. */
export type RemindErrorCode = RemindServerCode | "not_deployed" | "network";

export type RemindSuccess = {
  ok: true;
  team: string;
  remindedAt: string;
  nextAllowedAt: string | null;
  channels: RemindChannel[];
  /** Why email or the Hub notification reached nobody. WhatsApp's skip is dropped: it always applies. */
  skipped: RemindSkipReason[];
};
export const REMIND_SKIP_REASONS = ["no_email", "email_failed", "no_hub_account", "notification_failed"] as const;
export type RemindSkipReason = (typeof REMIND_SKIP_REASONS)[number];

export type RemindFailure = { ok: false; code: RemindErrorCode; nextAllowedAt: string | null };
export type RemindResult = RemindSuccess | RemindFailure;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const KNOWN = new Set<string>(REMIND_ERROR_CODES);

function isoOrNull(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  return Number.isNaN(new Date(value).getTime()) ? null : value;
}

function byStatus(status: number): RemindErrorCode {
  switch (status) {
    case 400:
      return "invalid_request";
    case 401:
      return "unauthenticated";
    case 403:
      return "forbidden";
    case 404:
    case 405:
      return "not_deployed";
    case 409:
      return "already_submitted";
    case 429:
      return "cooldown";
    case 503:
      return "channel_unavailable";
    default:
      return "server_error";
  }
}

export function parseRemindSuccess(body: unknown): RemindSuccess | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const remindedAt = isoOrNull(record.remindedAt);
  if (typeof record.team !== "string" || !remindedAt) return null;
  const channels = Array.isArray(record.channels)
    ? REMIND_CHANNELS.filter((channel) => (record.channels as unknown[]).includes(channel))
    : [];
  const reasons = Array.isArray(record.skipped)
    ? (record.skipped as unknown[]).map((item) =>
        item && typeof item === "object" ? (item as { reason?: unknown }).reason : null,
      )
    : [];
  const skipped = REMIND_SKIP_REASONS.filter((reason) => reasons.includes(reason));
  return { ok: true, team: record.team, remindedAt, nextAllowedAt: isoOrNull(record.nextAllowedAt), channels, skipped };
}

export function parseRemindFailure(status: number, body: unknown): RemindFailure {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const raw = typeof record.error === "string" ? record.error : null;
  const code: RemindErrorCode = raw && KNOWN.has(raw) ? (raw as RemindServerCode) : byStatus(status);
  return { ok: false, code, nextAllowedAt: code === "cooldown" ? isoOrNull(record.nextAllowedAt) : null };
}

export async function sendRemind(
  input: { serviceDate: string; team: string },
  fetchImpl: FetchLike = (url, init) => fetch(url, init),
  signal?: AbortSignal,
): Promise<RemindResult> {
  let response: Response;
  try {
    response = await fetchImpl(REMIND_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ serviceDate: input.serviceDate, team: input.team }),
      cache: "no-store",
      ...(signal ? { signal } : {}),
    });
  } catch {
    return { ok: false, code: "network", nextAllowedAt: null };
  }
  const body = await response.json().catch(() => null);
  if (response.ok) {
    return parseRemindSuccess(body) ?? { ok: false, code: "server_error", nextAllowedAt: null };
  }
  return parseRemindFailure(response.status, body);
}
