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
// existing_login_needs_admin_link) and an FFSA admin links it. The auth user is
// found by listing users (no generateLink: that would replace a pending login
// link on someone else's account).
//
// RACES (#845 review N1): nothing is ever rolled back after a 23505 (a unique
// violation means someone else now holds the row): a lost users-row insert
// re-reads the row and carries on as an existing account, and the grant
// rollback also skips an account that already holds any hulc_roles row. A true
// per-email lock needs SQL. Data's hulc_lock_invite (484) must run in the SAME
// transaction as the grant insert, which PostgREST calls cannot give (each rpc
// is its own transaction), so it is NOT called here: a standalone call would
// lock and release at once and protect nothing. R11 (the check-then-delete
// gap in rollbackInvitee) stays OPEN, pending a Data RPC that takes the lock
// and inserts the grant (and the users row) in one transaction: see
// to-hub-data-484.md. The auth user is found by Data's
// hulc_find_auth_user_by_email (484), not by scanning listUsers.
//
// ORDER (#845 review MF2; Lead 2 Dec, provisional): the grant needs the
// user's id (foreign key), so it cannot be written before the account exists.
// The route therefore: (1) runs every check, creating nothing; (2)
// prepareInvitee: create or REUSE the auth user, then the users row; (3) the
// grant; (4) ONLY THEN the setup email (sendInviteEmail). A failure at (3)
// rolls back what (2) created in this request (rollbackInvitee): the users row
// always, the auth user only if this request created it. A users-row failure
// deletes an auth user created in this request, and an orphaned auth user from
// an earlier failure is reused (found by listing auth users, and only if this flow marked it), so a re-invite
// never dies on "already registered". The email goes to anyone who has not
// finished setup, so a re-invite resends it. An account that finished setup is
// only granted: no email. The route answers the same either way.
//
// PLACEHOLDER WORDING: the invite subject and body below are drafts.

import "server-only";

import { applicantEmailIlikePattern } from "@/lib/applications/applicant-identity";
import { sendSetupLink } from "@/lib/auth/send-setup-link";
import { normalizeEmail } from "@/lib/phone";
import type { HulcRpcs } from "./db-types";
import { findUserByEmailPattern, type Client, type HubUser } from "./store";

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
  /** This request created the auth user (rolled back on a later failure). */
  createdAuth: boolean;
  /** This request created the users row (rolled back on a later failure). */
  createdRow: boolean;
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
    return { ok: true, invitee: { userId: args.existing.id, createdAuth: false, createdRow: false, needsSetup: !(await setupFinished(admin, args.existing.id)) } };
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
  const row = await admin.from("users").insert({
    id: userId,
    email: args.email,
    first_name: args.firstName,
    last_name: args.lastName,
    invited_at: new Date().toISOString(),
    status: "active",
  });
  if (row.error) {
    console.error("[hulc] invite users row failed", row.error.code ?? "error");
    if (row.error.code === "23505") {
      // Lost a race: someone else's row exists. Carry on as an existing account. Delete nothing.
      const winner = await lookupInvitee(admin, args.email);
      if (winner.ok && winner.existing) {
        return { ok: true, invitee: { userId: winner.existing.id, createdAuth: false, createdRow: false, needsSetup: !(await setupFinished(admin, winner.existing.id)) } };
      }
      return { ok: false, reason: "failed" };
    }
    // Nothing else exists yet: remove an auth user made here; an older marked orphan stays reusable.
    if (createdAuth) await deleteAuthUser(admin, userId);
    return { ok: false, reason: "failed" };
  }
  return { ok: true, invitee: { userId, createdAuth, createdRow: true, needsSetup: true } };
}

async function deleteAuthUser(admin: Client, userId: string): Promise<void> {
  try {
    const res = await admin.auth.admin.deleteUser(userId);
    if (res?.error) console.error("[hulc] invite rollback auth user failed", res.error.code ?? "error");
  } catch {
    console.error("[hulc] invite rollback auth user threw");
  }
}

/**
 * Undo what prepareInvitee created in THIS request, after the grant failed.
 * An account that already existed is never touched, and neither is one that
 * already holds ANY hulc_roles row (a concurrent invite may have granted it:
 * deleting the users row would cascade to that grant).
 */
export async function rollbackInvitee(admin: Client, invitee: PreparedInvitee): Promise<void> {
  if (!invitee.createdRow && !invitee.createdAuth) return;
  const held = await admin.from("hulc_roles").select("id").eq("user_id", invitee.userId).limit(1);
  if (held.error || (held.data ?? []).length > 0) {
    // In use (or unsure): leave it. A re-invite reuses it.
    console.error("[hulc] invite rollback skipped", held.error?.code ?? "in_use");
    return;
  }
  if (invitee.createdRow) {
    const res = await admin.from("users").delete().eq("id", invitee.userId);
    if (res.error) {
      // Leave the auth user too: deleting it would orphan this row. A re-invite reuses both.
      console.error("[hulc] invite rollback users row failed", res.error.code ?? "error");
      return;
    }
  }
  if (invitee.createdAuth) await deleteAuthUser(admin, invitee.userId);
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
