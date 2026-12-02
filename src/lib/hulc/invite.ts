// Email invite for a HULC role (Jack: email invite only; Google sign-in
// stays off, so there is no OAuth path here at all).
//
// ORDER (#845 review MF2; Lead 2 Dec, provisional): the grant needs the
// user's id (foreign key), so it cannot be written before the account exists.
// The route therefore: (1) runs every check, creating nothing; (2)
// prepareInvitee: create or REUSE the auth user, then the users row; (3) the
// grant; (4) ONLY THEN the setup email (sendInviteEmail). A failure at (3)
// rolls back what (2) created in this request (rollbackInvitee): the users row
// always, the auth user only if this request created it. A users-row failure
// deletes an auth user created in this request, and an orphaned auth user from
// an earlier failure is reused (found through generateLink), so a re-invite
// never dies on "already registered". The email goes to anyone who has not
// finished setup, so a re-invite resends it. An account that finished setup is
// only granted: no email. The route answers the same either way.
//
// PLACEHOLDER WORDING: the invite subject and body below are drafts.

import "server-only";

import { applicantEmailIlikePattern } from "@/lib/applications/applicant-identity";
import { sendSetupLink } from "@/lib/auth/send-setup-link";
import { normalizeEmail } from "@/lib/phone";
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

/**
 * Create or reuse the account. Call only after every grant check passed.
 * Never sends email.
 */
export async function prepareInvitee(
  admin: Client,
  args: { email: string; firstName: string; lastName: string | null; existing: HubUser | null }
): Promise<{ ok: true; invitee: PreparedInvitee } | { ok: false }> {
  if (args.existing) {
    return { ok: true, invitee: { userId: args.existing.id, createdAuth: false, createdRow: false, needsSetup: !(await setupFinished(admin, args.existing.id)) } };
  }
  let userId: string | undefined;
  let createdAuth = false;
  const created = await admin.auth.admin.createUser({
    email: args.email,
    email_confirm: true,
    user_metadata: { first_name: args.firstName, last_name: args.lastName },
  });
  if (!created?.error && created?.data?.user?.id) {
    userId = created.data.user.id;
    createdAuth = true;
  } else if (/already|registered|exists/i.test(created?.error?.message ?? "") || created?.error?.code === "email_exists") {
    // An auth user with no users row, left by an earlier failure: reuse it.
    const link = await admin.auth.admin.generateLink({ type: "magiclink", email: args.email });
    userId = link?.data?.user?.id;
  }
  if (!userId) {
    console.error("[hulc] invite auth user failed", created?.error?.code ?? created?.error?.status ?? "error");
    return { ok: false };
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
    // Nothing else exists yet: remove an auth user made here; an older orphan stays reusable.
    if (createdAuth) await deleteAuthUser(admin, userId);
    return { ok: false };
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
 * An account that already existed is never touched.
 */
export async function rollbackInvitee(admin: Client, invitee: PreparedInvitee): Promise<void> {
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
