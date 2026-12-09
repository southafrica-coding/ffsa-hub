import { NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { signEmailChangeToken } from "@/lib/tokens/email-change";
import {
  emailChangeConfirmHtml,
  emailChangeRequestedNoticeHtml,
} from "@/lib/email/templates/email-change";
import { getResend } from "@/lib/email/resend";
import { getRateLimiter, retryAfterSeconds } from "@/lib/rate-limit";
import { userHasPassword } from "@/lib/auth/account-state";
import {
  emailTakenByAnother,
  getPendingEmailChange,
  isValidLoginEmail,
  normalizeLoginEmail,
} from "@/lib/users/apply-email-change";

const RATE_LIMIT = { limit: 5, windowSeconds: 60 * 60 };

function fromAddress() {
  const fromEmail = (process.env.RESEND_FROM_EMAIL || "noreply@ffsahub.com").trim();
  return `Fire & Fragrance SA <${fromEmail}>`;
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const newEmail =
    typeof body?.newEmail === "string" ? normalizeLoginEmail(body.newEmail) : "";
  const currentPassword =
    typeof body?.currentPassword === "string" ? body.currentPassword : "";

  if (!isValidLoginEmail(newEmail)) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }
  if (newEmail === (user.email ?? "").toLowerCase()) {
    return NextResponse.json({ error: "That's already your email address." }, { status: 400 });
  }

  const limit = await getRateLimiter().hit(`email-change:${user.id}`, RATE_LIMIT);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "You've tried this a few times already. Please wait an hour and try again." },
      { status: 429, headers: { "Retry-After": String(retryAfterSeconds(limit)) } }
    );
  }

  // Re-authenticate with the current password using a throwaway client that
  // doesn't touch the user's session cookies (so this check can't rotate or
  // clobber their live session).
  const verifier = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { cookies: { getAll: () => [], setAll: () => {} } }
  );
  const { error: reauthErr } = await verifier.auth.signInWithPassword({
    email: user.email ?? "",
    password: currentPassword,
  });
  if (reauthErr) {
    const hasPassword = await userHasPassword(createAdminClient(), user.id);
    return NextResponse.json(
      {
        error: hasPassword
          ? "Your current password is incorrect."
          : "You haven't set a password yet. Use Forgot password / first-time setup, then try again.",
      },
      { status: 403 }
    );
  }
  await verifier.auth.signOut({ scope: "local" });

  const admin = createAdminClient();

  // Reject if the new email is already in use on public.users or auth.users
  // (store buyers can exist only in Auth).
  if (await emailTakenByAnother(admin, newEmail, user.id)) {
    return NextResponse.json({ error: "That email is already in use." }, { status: 409 });
  }

  const { data: profile } = await admin
    .from("users")
    .select("first_name")
    .eq("id", user.id)
    .maybeSingle();

  const firstName = profile?.first_name || undefined;
  const oldEmail = (user.email ?? "").toLowerCase() || null;

  // Record the request first and sign the token with that row's created_at
  // so a slow confirm send, or clock skew, cannot make the user's own
  // fresh link look older than the audit event and be refused.
  const { data: recorded, error: auditErr } = await admin
    .from("audit_logs")
    .insert({
      user_id: user.id,
      action: "email_change_requested",
      resource_type: "users",
      resource_id: user.id,
      changes: { from: oldEmail, to: newEmail },
    })
    .select("created_at")
    .single();
  if (auditErr) {
    return NextResponse.json(
      { error: "Couldn't record the email change. Please try again." },
      { status: 500 }
    );
  }
  const recordedMs = recorded?.created_at ? Date.parse(recorded.created_at) : NaN;
  const issuedAt = Number.isFinite(recordedMs)
    ? Math.floor(recordedMs / 1000)
    : Math.floor(Date.now() / 1000);

  const siteUrl =
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "http://localhost:3000";
  const token = signEmailChangeToken(user.id, newEmail, issuedAt);
  const confirmUrl = `${siteUrl}/account/confirm-email?token=${encodeURIComponent(token)}`;

  const from = fromAddress();
  try {
    const { error: sendErr } = await getResend().emails.send({
      from,
      to: newEmail,
      subject: "Confirm your new FFSA Hub email",
      html: emailChangeConfirmHtml({
        firstName,
        confirmUrl,
        newEmail,
      }),
    });
    if (sendErr) {
      throw sendErr;
    }
  } catch {
    return NextResponse.json(
      { error: "Couldn't send the confirmation email. Please try again." },
      { status: 500 }
    );
  }

  if (oldEmail && oldEmail !== newEmail) {
    try {
      await getResend().emails.send({
        from,
        to: oldEmail,
        subject: "Your FFSA Hub email change was requested",
        html: emailChangeRequestedNoticeHtml({
          firstName,
          oldEmail,
          newEmail,
        }),
      });
    } catch {
      // The confirmation mail already went to the new address. Don't fail
      // the request if the notice to the old one can't go out.
    }
  }

  return NextResponse.json({ ok: true, email: newEmail });
}

// Cancel a pending self-service email change. The current address stays
// in force; any outstanding confirm link for this user is rejected until
// they request a new one.
export async function DELETE() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const admin = createAdminClient();
  const pending = await getPendingEmailChange(admin, user.id);
  if (!pending) {
    return NextResponse.json({ error: "No email change is waiting to be confirmed." }, { status: 404 });
  }

  const { error: auditErr } = await admin.from("audit_logs").insert({
    user_id: user.id,
    action: "email_change_cancelled",
    resource_type: "users",
    resource_id: user.id,
    changes: { from: (user.email ?? "").toLowerCase() || null, to: pending },
  });
  if (auditErr) {
    return NextResponse.json(
      { error: "Couldn't cancel the email change. Please try again." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
