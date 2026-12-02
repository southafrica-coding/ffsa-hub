// FFSA Hub — "Resend acceptance email" for one accepted applicant.
//
// Sends ONLY the acceptance email again. It never creates, mints or sends an
// account setup / invite link: no onboarding invite, no auth admin call, no
// setup-link documents. (Resend Invite is the action that mints a link.)
//
// Which acceptance email? The one the applicant was meant to get:
//   - application_accepted (what a brand-new account gets from the accept
//     route) when the ledger shows they were sent it, or when they still have
//     no password. Sent with NO inviteUrl, so there is no button and no link.
//     The account paragraph is chosen from the account's real state so it
//     never promises a link we are not sending (see `accountNoteFor`).
//   - enrollment_confirmation (what an applicant with an existing account
//     gets) otherwise. It never had a setup link.
//
// Double-send guard: refuses while an acceptance email for this application
// is already queued or sent inside the cooldown, read from the existing email
// ledger (email_messages, migration 141). No new table.
//
// Audit: one audit_logs row per email actually sent, ids only (no address,
// name or message text).

import { sendTransactional } from "@/lib/email/send-transactional";
import { applicationAcceptedEmailHtml } from "@/lib/email/templates/application-accepted";
import { plainTextToEmailHtml, substitutePlaceholders } from "@/lib/email/placeholders";
import { userHasPassword } from "@/lib/auth/account-state";
import { buildEnrollmentConfirmation, type AcceptanceProgram } from "@/lib/schools/acceptance-email";
import { formatInviteDate } from "@/lib/schools/setup-invite-schedule";
import { RESEND_ACCEPTANCE_COOLDOWN_MINUTES, type ResendAcceptanceErrorCode } from "@/lib/schools/resend-acceptance-codes";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export type ResendTemplate = "application_accepted" | "enrollment_confirmation";
export type AccountNote = "held" | "already_sent" | "none";

export type ResendAcceptanceResult =
  | { ok: true; email: string; template: ResendTemplate; accountNote: AccountNote | null }
  | { ok: false; code: ResendAcceptanceErrorCode; retryAfterSeconds?: number };

const fail = (code: ResendAcceptanceErrorCode, retryAfterSeconds?: number): ResendAcceptanceResult =>
  retryAfterSeconds === undefined ? { ok: false, code } : { ok: false, code, retryAfterSeconds };

const ACCEPTANCE_CATEGORIES: ResendTemplate[] = ["application_accepted", "enrollment_confirmation"];
// A failed, dropped or bounced send does not count: the applicant never got it.
const LIVE_STATUSES = ["queued", "sent", "delivered", "opened"];

type UserRow = { email: string | null; first_name: string | null; invited_at: string | null; setup_invite_due_on: string | null };

/**
 * What the account paragraph may say when the email carries no link.
 *  - has a password, or state unknown: say nothing about setup.
 *  - link held back for later (migration 230): the original wording and date.
 *  - link already emailed: say so, and point at "Forgot password".
 */
export function accountNoteFor(
  user: Pick<UserRow, "invited_at" | "setup_invite_due_on"> | null,
  hasPassword: boolean
): { note: AccountNote; setupInviteOn: string | null } {
  if (!user || hasPassword) return { note: "none", setupInviteOn: null };
  if (!user.invited_at && user.setup_invite_due_on) {
    return { note: "held", setupInviteOn: formatInviteDate(user.setup_invite_due_on) };
  }
  if (user.invited_at) return { note: "already_sent", setupInviteOn: null };
  return { note: "none", setupInviteOn: null };
}

export async function resendAcceptanceEmail(
  admin: Client,
  input: { responseId: string; actorId: string; now?: Date }
): Promise<ResendAcceptanceResult> {
  const now = input.now ?? new Date();
  try {
    const { data: resp, error: respError } = await admin
      .from("application_responses")
      .select(
        "id, status, program_id, user_id, applicant_email, applicant_info, programs(name, acceptance_email_subject, acceptance_email_body)"
      )
      .eq("id", input.responseId)
      .maybeSingle();
    if (respError) throw new Error(respError.message);
    if (!resp) return fail("not_found");
    if (resp.status !== "accepted") return fail("not_accepted");

    let user: UserRow | null = null;
    if (resp.user_id) {
      const { data, error } = await admin
        .from("users")
        .select("email, first_name, invited_at, setup_invite_due_on")
        .eq("id", resp.user_id)
        .maybeSingle();
      if (error) throw new Error(error.message);
      user = data ?? null;
    }

    const info = (resp.applicant_info ?? {}) as { email?: string; first_name?: string };
    // Same rule as every other acceptance send: the account's address wins.
    const email = (user?.email || resp.applicant_email || info.email || "").trim() || null;
    if (!email) return fail("no_email");
    const firstName = user?.first_name || info.first_name || "there";

    // ── Double-send guard, from the email ledger ──────────────────────────
    const cutoff = new Date(now.getTime() - RESEND_ACCEPTANCE_COOLDOWN_MINUTES * 60_000).toISOString();
    const { data: recent, error: recentError } = await admin
      .from("email_messages")
      .select("created_at")
      .eq("source_type", "school_application")
      .eq("source_id", input.responseId)
      .in("category", ACCEPTANCE_CATEGORIES)
      .in("status", LIVE_STATUSES)
      .gte("created_at", cutoff)
      .order("created_at", { ascending: false })
      .limit(1);
    if (recentError) throw new Error(recentError.message);
    const last = (recent as Array<{ created_at: string }> | null)?.[0];
    if (last) {
      const readyAt = new Date(last.created_at).getTime() + RESEND_ACCEPTANCE_COOLDOWN_MINUTES * 60_000;
      return fail("recently_sent", Math.max(1, Math.ceil((readyAt - now.getTime()) / 1000)));
    }

    // ── Which acceptance email did they get? ──────────────────────────────
    const { data: history, error: historyError } = await admin
      .from("email_messages")
      .select("category")
      .eq("source_type", "school_application")
      .eq("source_id", input.responseId)
      .in("category", ACCEPTANCE_CATEGORIES);
    if (historyError) throw new Error(historyError.message);
    const earlier = new Set(((history ?? []) as Array<{ category: string | null }>).map((r) => r.category));

    const hasPassword = resp.user_id ? await userHasPassword(admin, resp.user_id) : true;
    const template: ResendTemplate =
      earlier.has("application_accepted") || !hasPassword ? "application_accepted" : "enrollment_confirmation";

    const program: AcceptanceProgram = resp.programs ?? {
      name: "your school",
      acceptance_email_subject: null,
      acceptance_email_body: null,
    };

    let subject: string;
    let html: string;
    let accountNote: AccountNote | null = null;
    if (template === "application_accepted") {
      const placeholders = { first_name: firstName, program_name: program.name };
      const customSubject = program.acceptance_email_subject
        ? substitutePlaceholders(program.acceptance_email_subject, placeholders)
        : null;
      const customBodyHtml = program.acceptance_email_body
        ? plainTextToEmailHtml(substitutePlaceholders(program.acceptance_email_body, placeholders))
        : null;
      const account = accountNoteFor(user, hasPassword);
      accountNote = account.note;
      subject = customSubject ?? `You've been accepted to ${program.name}`;
      html = applicationAcceptedEmailHtml({
        firstName,
        programName: program.name,
        inviteUrl: null, // never: this action does not mint or send a setup link
        setupInviteOn: account.setupInviteOn,
        customBodyHtml,
        accountNote: account.note === "held" ? undefined : account.note,
      });
    } else {
      ({ subject, html } = buildEnrollmentConfirmation(
        program,
        firstName,
        process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000"
      ));
    }

    const sent = await sendTransactional({
      to: email,
      subject,
      html,
      category: template,
      sourceType: "school_application",
      sourceId: input.responseId,
      reason: `Acceptance email resent by staff (${program.name})`,
      // The school's acceptance documents only. Not account_setup_link: those ride with the setup link.
      programDocuments: { programId: resp.program_id, emailType: "application_accepted" },
    });
    if (!sent.ok) {
      console.error("[resend-acceptance] send failed", sent.suppressed ? "suppressed" : sent.error);
      return fail(sent.suppressed ? "email_suppressed" : "send_failed");
    }

    // Ids only. No address, name or message text.
    const logged = await admin.from("audit_logs").insert({
      user_id: input.actorId,
      action: "resend_acceptance",
      resource_type: "application_responses",
      resource_id: input.responseId,
      changes: {
        program_id: resp.program_id,
        recipient_user_id: resp.user_id ?? null,
        template,
        account_note: accountNote,
        message_id: sent.id,
      },
    });
    // The email is already out and cannot be recalled; say so in the log, not to the admin.
    if (logged?.error) console.error("[resend-acceptance] audit write failed", logged.error.message);

    return { ok: true, email, template, accountNote };
  } catch (e) {
    console.error("[resend-acceptance] failed", e instanceof Error ? e.message : String(e));
    return fail("server_error");
  }
}
