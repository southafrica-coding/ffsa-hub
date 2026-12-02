// HULC volunteer confidentiality agreement (delta 3, PROVISIONAL pending Jack).
//
// A volunteer who skips the staff profile gate (hulcSkipsStaffProfileGate:
// HULC-role-only, not FFSA staff, no department membership) never accepts the
// staff agreements, so they accept this one instead before the HULC data
// routes open for them. FFSA admins and staff are not asked.
//
// DEFAULT OFF: the gate is enforced only while HULC_AGREEMENT_REQUIRED is
// exactly "true", and nothing in the repo sets it. Storage is Data's table
// (hulc_confidentiality_acceptances: user_id, version, accepted_at; ask in
// to-hub-data-delta3.md). While the table is missing the routes answer 500
// server_error rather than pretend anyone accepted, which is why the flag
// stays off until Data's migration is applied.

import "server-only";

import { HULC_AGREEMENT_FLAG, HULC_AGREEMENT_VERSION, type HulcAgreementStatus } from "./contract";
import { hulcSkipsStaffProfileGate } from "./profile-gate";
import { readAcceptance, type Client } from "./store";

export function hulcAgreementRequired(): boolean {
  return process.env[HULC_AGREEMENT_FLAG] === "true";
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
