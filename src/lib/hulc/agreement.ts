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
// wording behind the version is still a PLACEHOLDER. The current version is
// Data's hulc_current_agreement_version() (not a Backend constant). Storage is
// Data's table (hulc_confidentiality_acceptances, 484): reads are the caller's
// own rows through the session, writes go through hulc_accept_agreement (any
// other version is 22023). While 484 is not applied the routes answer 500
// server_error rather than pretend anyone accepted.

import "server-only";

import { HULC_AGREEMENT_FLAG, type HulcAgreementStatus } from "./contract";
import { hulcFollowUpEnabled } from "./flags";
import { hulcSkipsStaffProfileGate } from "./profile-gate";
import { currentAgreementVersion, listOwnAcceptedVersions, type Client } from "./store";

/** ON by default (Lead, provisional): off only for the exact string "false". Only matters while HULC follow-up is on. */
export function hulcAgreementRequired(): boolean {
  return hulcFollowUpEnabled() && process.env[HULC_AGREEMENT_FLAG] !== "false";
}

export type AgreementCheck = { ok: true; status: HulcAgreementStatus } | { ok: false; reason: "storage" };

/**
 * Accepted? The current version and the caller's acceptances are read in
 * parallel (one RPC + one table read). `required` is the flag AND the caller
 * being a gated volunteer.
 */
export async function agreementStatus(user: Client, userId: string, isFfsaAdmin: boolean): Promise<AgreementCheck> {
  const [versionRes, acceptedRes] = await Promise.all([currentAgreementVersion(user), listOwnAcceptedVersions(user, userId)]);
  if (versionRes.error || acceptedRes.error) return { ok: false, reason: "storage" };
  const version = versionRes.data;
  const accepted = acceptedRes.data.includes(version);
  const flagOn = hulcAgreementRequired();
  // Only look at who the caller is when it can change the answer.
  const required = flagOn && !accepted && !isFfsaAdmin && (await hulcSkipsStaffProfileGate(user, userId));
  return { ok: true, status: { accepted, version, required } };
}
