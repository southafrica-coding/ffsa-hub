// HULC volunteer confidentiality agreement (delta 3, PROVISIONAL pending Jack).
//
// A volunteer who skips the staff profile gate (hulcSkipsStaffProfileGate:
// HULC-role-only, not FFSA staff, no department membership) never accepts the
// staff agreements, so they accept this one instead before the HULC data
// routes open for them. FFSA admins and staff are not asked.
//
// DEFAULT ON (Lead, 3 Dec, provisional pending Jack): the gate is enforced
// unless HULC_AGREEMENT_REQUIRED is exactly "false", and only while HULC
// follow-up itself is on, so nothing changes with the follow-up flag off. The
// wording behind the version is still a PLACEHOLDER. Storage is Data's table
// (hulc_confidentiality_acceptances, 484): reads are the caller's own rows
// through the session, writes go through hulc_accept_agreement. While 484 is
// not applied the routes answer 500 server_error rather than pretend anyone
// accepted.

import "server-only";

import { HULC_AGREEMENT_FLAG, HULC_AGREEMENT_VERSION, type HulcAgreementStatus } from "./contract";
import { hulcFollowUpEnabled } from "./flags";
import { hulcSkipsStaffProfileGate } from "./profile-gate";
import { readAcceptance, type Client } from "./store";

/** ON by default (Lead, provisional): off only for the exact string "false". Only matters while HULC follow-up is on. */
export function hulcAgreementRequired(): boolean {
  return hulcFollowUpEnabled() && process.env[HULC_AGREEMENT_FLAG] !== "false";
}

export type AgreementCheck = { ok: true; status: HulcAgreementStatus } | { ok: false; reason: "storage" };

/** Accepted? read with the caller's session (own rows). `required` is the flag AND the caller being a gated volunteer. */
export async function agreementStatus(user: Client, userId: string, isFfsaAdmin: boolean): Promise<AgreementCheck> {
  const version = HULC_AGREEMENT_VERSION;
  const accepted = await readAcceptance(user, userId, version);
  if (accepted.error) return { ok: false, reason: "storage" };
  const flagOn = hulcAgreementRequired();
  // Only look at who the caller is when it can change the answer.
  const required = flagOn && !accepted.data && !isFfsaAdmin && (await hulcSkipsStaffProfileGate(user, userId));
  return { ok: true, status: { accepted: accepted.data, version, required } };
}
