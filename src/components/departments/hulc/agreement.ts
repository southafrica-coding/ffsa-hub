/**
 * The HULC volunteer confidentiality agreement: our own typed client (the routes are confirmed
 * by Backend but NOT in contract.ts yet; do not edit contract.ts).
 *
 *   GET  <hulc base>/agreement            -> { accepted: boolean, version: string }
 *   POST <hulc base>/agreement {version}  -> 201 { accepted: true }
 *                                          | 409 { code: "agreement_outdated" } (a newer version is out)
 *   Any HULC data route                   -> 403 { code: "agreement_required" } until accepted
 *
 * The agreement route itself is exempt from agreement_required. Like api.ts, every call
 * resolves (never throws), and server text is never kept: only `code` is read.
 */
import { createContext } from "react";
import { HULC_DEPARTMENT_SLUG, hulcApiBase } from "@/lib/hulc/contract";
import { AGREEMENT_WORDING } from "./copy";
import { errorCodeFromResponse, errorCodeFromStatus, type HulcUiCode } from "./errors";

/** The one place the path lives: a one-line change if Backend's path differs. */
export const HULC_AGREEMENT_API = `${hulcApiBase(HULC_DEPARTMENT_SLUG)}/agreement` as const;

export type AgreementStatus =
  | { kind: "ok"; accepted: boolean; version: string }
  /** 404: the route isn't there yet (waiting on Backend). */
  | { kind: "unavailable" }
  | { kind: "error"; code: HulcUiCode };

export type AgreementAccept = { kind: "ok" } | { kind: "outdated" } | { kind: "error"; code: HulcUiCode };

export interface AgreementClient {
  get(): Promise<AgreementStatus>;
  accept(version: string): Promise<AgreementAccept>;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** Same shape rule as an idempotency key: short, plain characters. Anything else is refused. */
const VERSION = /^[A-Za-z0-9._-]{1,64}$/;

async function readBody(response: Response): Promise<unknown> {
  try {
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

function failureCode(status: number, body: unknown): HulcUiCode {
  const code = errorCodeFromResponse(body);
  return code === "unknown" ? errorCodeFromStatus(status) : code;
}

export function createAgreementClient({ fetch: injected }: { fetch?: FetchLike } = {}): AgreementClient {
  const doFetch: FetchLike = injected ?? ((input, init) => fetch(input, init));
  const init = (method: "GET" | "POST", body?: unknown): RequestInit => ({
    method,
    credentials: "include",
    cache: "no-store",
    headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  return {
    async get() {
      let response: Response;
      try {
        response = await doFetch(HULC_AGREEMENT_API, init("GET"));
      } catch {
        return { kind: "error", code: "network" };
      }
      const body = await readBody(response);
      if (response.status === 404) return { kind: "unavailable" };
      if (!response.ok) return { kind: "error", code: failureCode(response.status, body) };
      if (!isRecord(body) || typeof body.accepted !== "boolean" || typeof body.version !== "string" || !VERSION.test(body.version)) {
        return { kind: "error", code: "server_error" };
      }
      return { kind: "ok", accepted: body.accepted, version: body.version };
    },

    async accept(version) {
      let response: Response;
      try {
        response = await doFetch(HULC_AGREEMENT_API, init("POST", { version }));
      } catch {
        return { kind: "error", code: "network" };
      }
      const body = await readBody(response);
      if (response.ok) return isRecord(body) && body.accepted === true ? { kind: "ok" } : { kind: "error", code: "server_error" };
      const code = failureCode(response.status, body);
      if (response.status === 409 && code === "agreement_outdated") return { kind: "outdated" };
      return { kind: "error", code };
    },
  };
}

/** The wording for a version, or null when the UI has none (the screen then says "ask your captain"). */
export function agreementWording(version: string | null | undefined) {
  if (!version || !Object.prototype.hasOwnProperty.call(AGREEMENT_WORDING, version)) return null;
  return AGREEMENT_WORDING[version]!;
}

/** A failed HULC call that means "accept the agreement first". */
export function isAgreementRequired(result: unknown): boolean {
  return isRecord(result) && result.ok === false && result.code === "agreement_required";
}

/**
 * Wraps every method of an API object so a result of 403 agreement_required calls `onRequired`.
 * Results pass through unchanged.
 */
export function withAgreementRequired<A extends object>(api: A, onRequired: () => void): A {
  const wrapped: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(api)) {
    if (typeof value !== "function") {
      wrapped[key] = value;
      continue;
    }
    wrapped[key] = async (...args: unknown[]) => {
      const result: unknown = await (value as (...a: unknown[]) => unknown).apply(api, args);
      if (isAgreementRequired(result)) {
        try {
          onRequired();
        } catch {
          // A failing callback must not break the call that noticed.
        }
      }
      return result;
    };
  }
  return wrapped as A;
}

/** Set by AgreementGate. useHulcAccess reports agreement_required through it. */
export const HulcAgreementContext = createContext<{ required: () => void } | null>(null);
