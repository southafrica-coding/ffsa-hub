// Shared read-only Planning Center client.
// Auth follows src/lib/missio/serve-join/pco-client.ts (HTTP Basic from
// PCO_APP_ID / PCO_SECRET) but is copied rather than imported so Missio is untouched.
// Only GET requests are ever issued.

import type { PcoJsonApiListResponse } from "./types";

export const PCO_SERVICES_BASE = "https://api.planningcenteronline.com/services/v2";
export const PCO_DEFAULT_TIMEOUT_MS = 8_000;
const PCO_RATE_WINDOW_MS = 20_000;
const PCO_RATE_MAX = 80;

export class PcoReadError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "PcoReadError";
    this.status = status;
  }
}

/** HTTP Basic header for the Planning Center token, or null when PCO_APP_ID / PCO_SECRET are not both set. Never log it. */
export function buildPcoBasicAuth(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const appId = env.PCO_APP_ID?.trim();
  const secret = env.PCO_SECRET?.trim();
  if (!appId || !secret) return null;
  return `Basic ${Buffer.from(`${appId}:${secret}`, "utf8").toString("base64")}`;
}

export class SlidingWindowLimiter {
  private readonly timestamps: number[] = [];
  constructor(
    private readonly maxRequests: number = PCO_RATE_MAX,
    private readonly windowMs: number = PCO_RATE_WINDOW_MS,
    private readonly now: () => number = () => Date.now()
  ) {}

  tryTake(): boolean {
    const current = this.now();
    const cutoff = current - this.windowMs;
    while (this.timestamps.length > 0 && this.timestamps[0] <= cutoff) this.timestamps.shift();
    if (this.timestamps.length >= this.maxRequests) return false;
    this.timestamps.push(current);
    return true;
  }
}

export interface PcoClientOptions {
  authHeader: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  limiter?: SlidingWindowLimiter;
}

/** Strictly GET-only Planning Center Services v2 client. */
export class PcoReadOnlyClient {
  private readonly authHeader: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly limiter: SlidingWindowLimiter;

  constructor(options: PcoClientOptions) {
    this.authHeader = options.authHeader;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? PCO_DEFAULT_TIMEOUT_MS;
    this.limiter = options.limiter ?? new SlidingWindowLimiter();
  }

  async getList(path: string, params?: Record<string, string | number | undefined>): Promise<PcoJsonApiListResponse> {
    if (!this.limiter.tryTake()) throw new PcoReadError("Planning Center local rate limit reached", 429);
    let url: URL;
    try {
      url = new URL(path.startsWith("http") ? path : `${PCO_SERVICES_BASE}${path.startsWith("/") ? "" : "/"}${path}`);
    } catch {
      throw new PcoReadError("Invalid Planning Center request path");
    }
    // Never send the Basic auth credentials to any origin other than Planning Center.
    if (url.origin !== new URL(PCO_SERVICES_BASE).origin) {
      throw new PcoReadError("Refusing to send Planning Center credentials to a different origin");
    }
    if (params) for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));

    let response: Response;
    try {
      response = await this.fetchImpl(url.toString(), {
        method: "GET",
        headers: { Authorization: this.authHeader, Accept: "application/vnd.api+json" },
        cache: "no-store",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new PcoReadError(err instanceof Error ? err.message : "Planning Center network error");
    }
    if (!response.ok) throw new PcoReadError(`Planning Center request failed with HTTP ${response.status}`, response.status);
    return (await response.json()) as PcoJsonApiListResponse;
  }
}
