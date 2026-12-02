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
  cannot_grant_self: "You can't give a role to yourself.",
  consent_unavailable: "Consent wording isn't set up yet, so guests can't be added with a number.",
  gap_unresolved: "Add or explain every gap before closing.",
  owner_not_eligible: "That person can't take follow-ups on this campus.",
  opt_out_locked: "This person opted out. A captain can reverse that, with a reason.",
  busy: "Someone else changed this just now. Please try again.",
  already_owned: "Someone already has this person.",
  agreement_required: "Please read and accept the HULC volunteer agreement first.",
  agreement_outdated: "The agreement has been updated. Please read it again.",
  existing_login_needs_admin_link: "That email already has a Hub or Store login. An FFSA admin has to link it before it can be given a HULC role.",
  minor_not_allowed: "Under-18s can't be reconnected or have answers attached.",
  already_resolved: "That request has already been dealt with.",
  use_confirm_reconnect: "This person asked to reconnect: confirm that request instead.",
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
  cannot_grant_self: 403,
  consent_unavailable: 409,
  gap_unresolved: 409,
  owner_not_eligible: 409,
  opt_out_locked: 409,
  busy: 409,
  already_owned: 409,
  agreement_required: 403,
  agreement_outdated: 409,
  existing_login_needs_admin_link: 409,
  minor_not_allowed: 400,
  already_resolved: 409,
  use_confirm_reconnect: 409,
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
      // Also an under-18 flip with a core-team owner, or a deactivated owner (483).
      return "owner_not_eligible";
    case "HU003":
      return "gap_unresolved";
    case "HU004":
      return "night_closed";
    case "40001":
      // Serialisation failure; callers retry once before mapping (Data, 483).
      return "busy";
    case "22023":
      // opt_out_locked: a captain reverses an opt-out with a reason (hulc_reverse_opt_out).
      if ((error.message ?? "").startsWith("opt_out_locked")) return "opt_out_locked";
      if ((error.message ?? "").startsWith("already_resolved")) return "already_resolved";
      if ((error.message ?? "").startsWith("use_confirm_reconnect")) return "use_confirm_reconnect";
      return "invalid_input";
    case "HU005":
    case "HU006":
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
