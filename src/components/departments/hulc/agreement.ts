/**
 * The HULC volunteer confidentiality agreement: a small typed client on the contract's routes.
 *
 *   GET  <hulc base>/agreement            -> HulcAgreementStatus { accepted, version, required }
 *                                          version may be "" when required is false (no gate)
 *   POST <hulc base>/agreement {version}  -> 201 HulcAgreementResult { accepted: true }
 *                                          | 400 invalid_input (wrong version; body may include
 *                                            the current version to show again)
 *   Any HULC data route                   -> 403 agreement_required until accepted
 *   Never hardcode a version string: POST exactly what GET just returned.
 *
 * /agreement, /campuses and /night-types are never gated. Like api.ts, every call resolves
 * (never throws), and server text is never kept: only `code` is read.
 */
import { createContext } from "react";
import {
  HULC_DEPARTMENT_SLUG,
  hulcApiBase,
  type HulcAgreementBody,
  type HulcAgreementStatus,
} from "@/lib/hulc/contract";
import { AGREEMENT_WORDING } from "./copy";
import { errorCodeFromResponse, errorCodeFromStatus, type HulcUiCode } from "./errors";

export const HULC_AGREEMENT_API = `${hulcApiBase(HULC_DEPARTMENT_SLUG)}/agreement` as const;

export type AgreementStatus = ({ kind: "ok" } & HulcAgreementStatus) | { kind: "error"; code: HulcUiCode };

export type AgreementAccept =
  | { kind: "ok" }
  | { kind: "stale"; version: string | null }
  | { kind: "error"; code: HulcUiCode };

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

/** The current version from a 400 invalid_input body, if it is a string we can POST. */
function readVersion(body: unknown): string | null {
  if (!isRecord(body) || typeof body.version !== "string") return null;
  return body.version && VERSION.test(body.version) ? body.version : null;
}

export function createAgreementClient({ fetch: injected }: { fetch?: FetchLike } = {}): AgreementClient {
  const doFetch: FetchLike = injected ?? ((input, init) => fetch(input, init));
  const init = (method: "GET" | "POST", body?: HulcAgreementBody): RequestInit => ({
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
      if (!response.ok) return { kind: "error", code: failureCode(response.status, body) };
      if (
        !isRecord(body) ||
        typeof body.accepted !== "boolean" ||
        typeof body.required !== "boolean" ||
        typeof body.version !== "string" ||
        (body.version !== "" && !VERSION.test(body.version))
      ) {
        return { kind: "error", code: "server_error" };
      }
      return { kind: "ok", accepted: body.accepted, version: body.version, required: body.required };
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
      // Wrong version is 400 invalid_input (not 409 agreement_outdated). Refresh from the body,
      // or leave version null so the gate re-GETs.
      if (code === "invalid_input") return { kind: "stale", version: readVersion(body) };
      return { kind: "error", code };
    },
  };
}

/** The placeholder wording for any non-empty version GET returned; null means "ask your captain". */
export function agreementWording(version: string | null | undefined) {
  if (!version) return null;
  return AGREEMENT_WORDING;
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
