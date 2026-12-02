import { NextResponse } from "next/server";
import type { HulcErrorBody, HulcErrorCode } from "./contract";

// One error shape for every HULC route: { error, code, fieldErrors? }.
// Clients never see database text; details go to the server log by code only.

const MESSAGES: Record<HulcErrorCode, string> = {
  invalid_input: "Please check the highlighted fields.",
  not_authenticated: "Please sign in.",
  forbidden: "You don't have access to this.",
  not_found: "Not found.",
  card_closed: "This card isn't open right now.",
  rate_limited: "Too many attempts. Try again shortly.",
  night_closed: "This night is already closed.",
  owner_at_cap: "They already have the most people they can follow up.",
  person_not_contactable: "This person asked not to be contacted, or was merged.",
  already_granted: "They already have that role here.",
  consent_unavailable: "Consent wording isn't set up yet, so guests can't be added with a number.",
  gap_unresolved: "Add or explain every gap before closing.",
  owner_not_eligible: "That person can't take follow-ups on this campus.",
  already_owned: "Someone already has this person.",
  server_error: "Something went wrong.",
};

const STATUS: Record<HulcErrorCode, number> = {
  invalid_input: 400,
  not_authenticated: 401,
  forbidden: 403,
  not_found: 404,
  card_closed: 404,
  rate_limited: 429,
  night_closed: 409,
  owner_at_cap: 409,
  person_not_contactable: 409,
  already_granted: 409,
  consent_unavailable: 409,
  gap_unresolved: 409,
  owner_not_eligible: 409,
  already_owned: 409,
  server_error: 500,
};

export function hulcStatus(code: HulcErrorCode): number {
  return STATUS[code];
}

export function hulcErrorBody(code: HulcErrorCode, extra?: Partial<HulcErrorBody> & Record<string, unknown>): HulcErrorBody {
  return { error: MESSAGES[code], code, ...extra };
}

export function hulcError(
  code: HulcErrorCode,
  extra?: Partial<HulcErrorBody> & Record<string, unknown>,
  headers?: Record<string, string>
) {
  return NextResponse.json(hulcErrorBody(code, extra), { status: STATUS[code], headers: { "Cache-Control": "no-store", ...headers } });
}

export function hulcJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

type DbError = { code?: string; message?: string } | null | undefined;

/**
 * Data's SQLSTATEs (docs/contracts/hulc-phase1.md section 5) to API codes.
 * 23505 (duplicate) is handled where it happens (same card, same number);
 * anywhere else it is a server error. HU008 (append-only) is a Backend bug.
 * Unknown codes are logged by SQLSTATE only, never with database text.
 */
export function mapHulcDbError(error: DbError, scope: string): HulcErrorCode {
  switch (error?.code) {
    case "HU001":
      return "owner_at_cap";
    case "HU002":
      return "owner_not_eligible";
    case "HU003":
      return "gap_unresolved";
    case "HU004":
      return "night_closed";
    case "HU005":
    case "HU006":
    case "22023":
    case "23514":
      return "invalid_input";
    case "HU009":
      return "person_not_contactable";
    case "42501":
      return "forbidden";
    case "P0002":
      return "not_found";
    default:
      console.error(`[hulc] ${scope} failed`, error?.code ?? "error");
      return "server_error";
  }
}
