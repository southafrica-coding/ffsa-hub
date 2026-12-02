// Email invite for a HULC role (Jack: email invite only; Google sign-in
// stays off, so there is no OAuth path here at all).
//
// An address with no Hub account gets an auth user (no password), a users
// row, and the standard 30-day /setup link by email (sendSetupLink), with
// HULC wording. An existing account is only granted the role; no email.
//
// PLACEHOLDER WORDING: the invite subject and body below are drafts.

import "server-only";

import { applicantEmailIlikePattern } from "@/lib/applications/applicant-identity";
import { sendSetupLink } from "@/lib/auth/send-setup-link";
import { normalizeEmail } from "@/lib/phone";
import { findUserByEmailPattern, type Client } from "./store";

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

export type InviteOutcome =
  | { ok: true; userId: string; created: boolean; emailSent: boolean; suppressed: boolean }
  | { ok: false; reason: "invalid_email" | "deactivated" | "failed" };

export async function ensureInvitedUser(
  admin: Client,
  args: { email: string; firstName: string; lastName: string | null; invitedBy: string; roleLabel: string }
): Promise<InviteOutcome> {
  const email = normalizeEmail(args.email);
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
  if (found.data) {
    if (!found.data.is_active) return { ok: false, reason: "deactivated" };
    return { ok: true, userId: found.data.id, created: false, emailSent: false, suppressed: false };
  }

  const created = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { first_name: args.firstName, last_name: args.lastName },
  });
  const userId: string | undefined = created?.data?.user?.id;
  if (created?.error || !userId) {
    console.error("[hulc] invite auth user failed", created?.error?.code ?? created?.error?.status ?? "error");
    return { ok: false, reason: "failed" };
  }
  const row = await admin.from("users").insert({
    id: userId,
    email,
    first_name: args.firstName,
    last_name: args.lastName,
    invited_at: new Date().toISOString(),
    status: "active",
  });
  if (row.error) {
    console.error("[hulc] invite users row failed", row.error.code ?? "error");
    return { ok: false, reason: "failed" };
  }
  const sent = await sendSetupLink(admin, {
    userId,
    email,
    firstName: args.firstName,
    createdBy: args.invitedBy,
    subject: HULC_INVITE_SUBJECT,
    html: (setupUrl) => hulcInviteHtml({ firstName: args.firstName, roleLabel: args.roleLabel, setupUrl }),
    category: "hulc_invite",
    sourceType: "hulc_role",
    reason: "They were invited to a HULC Follow-up role.",
  });
  return { ok: true, userId, created: true, emailSent: sent.ok, suppressed: !sent.ok && sent.suppressed === true };
}
