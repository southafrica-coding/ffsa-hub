// Email invite for a HULC role (Jack: email invite only; Google sign-in
// stays off, so there is no OAuth path here at all).
//
// WHICH LOGINS MAY BE REUSED (Lead 2 Dec, provisional): an auth user with no
// users row is reused ONLY when this invite flow made it (app_metadata
// hulc_invite = true, left behind by an earlier failure). app_metadata is
// service-role only; user_metadata is user-writable (auth.updateUser / signUp
// with the public key), so it is NEVER trusted for this check (#845 review MF4). Any other bare auth
// user, such as a Store buyer, is not converted and gets no login link from
// us: the invite stops with "needs_admin_link" (409
// existing_login_needs_admin_link) and the captain is told to ask an FFSA
// admin to link it. The auth user is found by Data's
// hulc_find_auth_user_by_email (484, ordered by created_at, id; we take the
// first row). No listUsers, no generateLink (that would replace a pending
// login link on someone else's account).
//
// GRANT AND ROLLBACK (Data r8): after the auth user exists, the route calls
// hulc_invite_grant (service role, one transaction under the per-email lock).
// That RPC inserts the public.users(id, email) row if missing, inserts or
// returns the live grant (`created` says which), and adds hulc_night_hosts
// for a host. The app never inserts users or hulc_roles itself, and never
// calls hulc_lock_invite (dropped). R11 is closed by this wiring. Bad input
// is 22023 (400). On a failure after createUser, rollbackInvitee calls
// hulc_invite_rollback(p_user_id, p_email) for the users row (has_roles
// guards kept). The RPC now also returns status (deleted, none,
// kept_not_invite, kept_referenced, has_roles); we log it and never
// delete the auth user (Lead: keep it as a marked orphan for a retry).
//
// ORDER: (1) every check, creating nothing; (2) prepareInvitee: create or
// reuse the auth user only; (3) hulc_invite_grant; (4) the setup email last.
// The email goes to anyone who has not finished setup, so a re-invite resends
// it. An account that finished setup is only granted: no email.
//
// PLACEHOLDER WORDING: the invite subject and body below are drafts.

import "server-only";

import { applicantEmailIlikePattern } from "@/lib/applications/applicant-identity";
import { sendSetupLink } from "@/lib/auth/send-setup-link";
import { normalizeEmail } from "@/lib/phone";
import type { HulcInviteGrantRow, HulcRpcs } from "./db-types";
import { findUserByEmailPattern, type Client, type HubUser, type Result, type RoleGrantRow } from "./store";
import type { HulcRole } from "./contract";

export const HULC_INVITE_SUBJECT = "You're invited to HULC Follow-up on FFSA Hub [PLACEHOLDER]";

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function hulcInviteHtml(args: { firstName: string | null; roleLabel: string; setupUrl: string }): string {
  const hello = args.firstName ? `Hi ${escapeHtml(args.firstName)},` : "Hi,";
  return [
    `<p>${hello}</p>`,
    `<p>You've been added to HULC Follow-up as ${escapeHtml(args.roleLabel)}. [PLACEHOLDER: approved wording to come]</p>`,
    `<p><a href="${escapeHtml(args.setupUrl)}">Set up your account</a> (link valid for 30 days).</p>`,
  ].join("\n");
}

export type InviteLookup =
  | { ok: true; email: string; existing: HubUser | null }
  | { ok: false; reason: "invalid_email" | "deactivated" | "failed" };

/** Read only. Case-insensitive; nothing is created. */
export async function lookupInvitee(admin: Client, rawEmail: string): Promise<InviteLookup> {
  const email = normalizeEmail(rawEmail);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, reason: "invalid_email" };
  let pattern: string;
  try {
    pattern = applicantEmailIlikePattern(email);
  } catch {
    return { ok: false, reason: "invalid_email" };
  }
  const found = await findUserByEmailPattern(admin, pattern);
  if (found.error) {
    console.error("[hulc] invite lookup failed", found.error.code ?? "error");
    return { ok: false, reason: "failed" };
  }
  if (found.data && !found.data.is_active) return { ok: false, reason: "deactivated" };
  return { ok: true, email, existing: found.data };
}

/** app_metadata flag (service role only) on auth users created here, so only they are reused after a failed invite. */
export const HULC_INVITE_MARK = "hulc_invite";

export type PreparedInvitee = {
  userId: string;
  /** This request created the auth user (kept as a marked orphan if the grant later fails). */
  createdAuth: boolean;
  /** No finished setup yet: they get the setup email. */
  needsSetup: boolean;
};

async function setupFinished(admin: Client, userId: string): Promise<boolean> {
  // onboarding_invites is not in the generated types (see onboarding-invite.ts).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (admin as any).from("onboarding_invites").select("id").eq("user_id", userId).not("used_at", "is", null).limit(1);
  if (error) return false; // unsure: send the email (harmless) rather than strand them
  return Array.isArray(data) && data.length > 0;
}

type FoundAuthUser = { id: string; marked: boolean };

/**
 * The auth user for an email, by Data's service-role RPC (484): one exact,
 * case-insensitive lookup, no listUsers scan and no bound. `hulc_invite` is
 * true only when app_metadata.hulc_invite is the boolean true (user_metadata
 * is never read). Null when not found or the call failed.
 */
async function findAuthUserByEmail(admin: Client, email: string): Promise<FoundAuthUser | null> {
  try {
    const args: HulcRpcs["hulc_find_auth_user_by_email"]["args"] = { p_email: email };
    const { data, error } = await admin.rpc("hulc_find_auth_user_by_email", args);
    if (error) {
      console.error("[hulc] invite auth lookup failed", error.code ?? "error");
      return null;
    }
    const hit = ((data ?? []) as HulcRpcs["hulc_find_auth_user_by_email"]["returns"])[0];
    return hit ? { id: hit.id, marked: hit.hulc_invite === true } : null;
  } catch {
    return null;
  }
}

export type PrepareResult = { ok: true; invitee: PreparedInvitee } | { ok: false; reason: "needs_admin_link" | "failed" };

/**
 * Create or reuse the account. Call only after every grant check passed.
 * Never sends email.
 */
export async function prepareInvitee(
  admin: Client,
  args: { email: string; firstName: string; lastName: string | null; existing: HubUser | null }
): Promise<PrepareResult> {
  if (args.existing) {
    return { ok: true, invitee: { userId: args.existing.id, createdAuth: false, needsSetup: !(await setupFinished(admin, args.existing.id)) } };
  }
  let userId: string | undefined;
  let createdAuth = false;
  const created = await admin.auth.admin.createUser({
    email: args.email,
    email_confirm: true,
    app_metadata: { [HULC_INVITE_MARK]: true },
    user_metadata: { first_name: args.firstName, last_name: args.lastName },
  });
  if (!created?.error && created?.data?.user?.id) {
    userId = created.data.user.id;
    createdAuth = true;
  } else if (/already|registered|exists/i.test(created?.error?.message ?? "") || created?.error?.code === "email_exists") {
    const found = await findAuthUserByEmail(admin, args.email);
    if (!found) {
      console.error("[hulc] invite: existing login not found");
      return { ok: false, reason: "failed" };
    }
    // A login this flow did not make (a Store buyer, say): never convert it.
    if (!found.marked) return { ok: false, reason: "needs_admin_link" };
    userId = found.id; // an orphan this flow left after a failed invite
  }
  if (!userId) {
    console.error("[hulc] invite auth user failed", created?.error?.code ?? created?.error?.status ?? "error");
    return { ok: false, reason: "failed" };
  }
  // The public.users row is inserted by hulc_invite_grant, not here.
  return { ok: true, invitee: { userId, createdAuth, needsSetup: true } };
}

/**
 * After a failure following createUser / invite_grant: Data's
 * hulc_invite_rollback (same lock) deletes the users row only if this flow
 * created it and the user has no hulc_roles row. Data only allows deleting
 * the auth user on status `deleted` or `none`; we keep the auth user in
 * every case (Lead, 3 Dec), with its app_metadata invite marker, so a retry
 * finds it through hulc_find_auth_user_by_email and reuses it. has_roles
 * true: the users row is kept (the RPC already refused to drop it). Unsure
 * (RPC error) leaves everything. The status is logged (no PII).
 */
export async function rollbackInvitee(admin: Client, args: { userId: string; email: string }): Promise<void> {
  try {
    const rpcArgs: HulcRpcs["hulc_invite_rollback"]["args"] = { p_user_id: args.userId, p_email: args.email };
    const { data, error } = await admin.rpc("hulc_invite_rollback", rpcArgs);
    if (error) {
      console.error("[hulc] invite rollback failed", error.code ?? "error");
      return;
    }
    const row = (Array.isArray(data) ? data[0] : data) as HulcRpcs["hulc_invite_rollback"]["returns"][number] | undefined;
    if (row?.status) console.info("[hulc] invite rollback", row.status);
    // Keep the has_roles guard: if they already have a role, do nothing more.
    // Never delete the auth user: a retry reuses the marked orphan.
    if (row?.has_roles === true) return;
  } catch {
    console.error("[hulc] invite rollback threw");
  }
}

/** Lock key for grant/rollback: when a users row exists, always that row's normalised email. */
export function inviteLockEmail(requestEmail: string, existing: { email?: string | null } | null): string {
  if (existing?.email) {
    const stored = normalizeEmail(existing.email);
    if (stored) return stored;
  }
  return requestEmail;
}

export type InviteGrantInput = {
  email: string;
  userId: string;
  role: HulcRole;
  campusId: string | null;
  regionId: string | null;
  nightId: string | null;
  expiresAt: string | null;
  grantedBy: string;
  note: string | null;
};

/** Service-role hulc_invite_grant: users row + grant (+ night host) in one locked transaction. */
export async function writeInviteGrant(admin: Client, input: InviteGrantInput): Promise<Result<{ grant: RoleGrantRow; created: boolean }>> {
  const args: HulcRpcs["hulc_invite_grant"]["args"] = {
    p_email: input.email,
    p_user_id: input.userId,
    p_role: input.role,
    p_campus_id: input.campusId,
    p_region_id: input.regionId,
    p_night_id: input.nightId,
    p_expires_at: input.expiresAt,
    p_granted_by: input.grantedBy,
    p_note: input.note,
  };
  const { data, error } = await admin.rpc("hulc_invite_grant", args);
  if (error) return { data: null, error };
  const row = (Array.isArray(data) ? data[0] : data) as HulcInviteGrantRow | undefined;
  if (!row?.id) return { data: null, error: { code: "P0002", message: "not_found" } };
  const { created, ...grant } = row;
  return { data: { grant: grant as RoleGrantRow, created: created === true }, error: null };
}

/**
 * Send the setup email. LAST step, only after the grant exists. Failures are
 * logged, never thrown, and never change the route's answer; a re-invite
 * resends. Returns whether an email went out.
 */
export async function sendInviteEmail(
  admin: Client,
  args: { userId: string; email: string; firstName: string | null; invitedBy: string; roleLabel: string }
): Promise<boolean> {
  try {
    const sent = await sendSetupLink(admin, {
      userId: args.userId,
      email: args.email,
      firstName: args.firstName,
      createdBy: args.invitedBy,
      subject: HULC_INVITE_SUBJECT,
      html: (setupUrl) => hulcInviteHtml({ firstName: args.firstName, roleLabel: args.roleLabel, setupUrl }),
      category: "hulc_invite",
      sourceType: "hulc_role",
      reason: "They were invited to a HULC Follow-up role.",
    });
    if (!sent.ok) console.error("[hulc] invite email not sent", sent.suppressed ? "suppressed" : "failed");
    return sent.ok;
  } catch {
    console.error("[hulc] invite email threw");
    return false;
  }
}
