import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyEmailChangeToken } from "@/lib/tokens/email-change";
import { applyConfirmedEmailChange } from "@/lib/users/apply-email-change";
import { emailChangeAppliedNoticeHtml } from "@/lib/email/templates/email-change";
import { getResend } from "@/lib/email/resend";

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const token = typeof body?.token === "string" ? body.token : "";

  const result = verifyEmailChangeToken(token);
  if (!result.valid || !result.userId || !result.newEmail) {
    return NextResponse.json(
      { error: "This link is invalid or has expired." },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const applied = await applyConfirmedEmailChange(admin, {
    userId: result.userId,
    newEmail: result.newEmail,
    issuedAt: result.issuedAt,
  });
  if (!applied.ok) {
    return NextResponse.json({ error: applied.error }, { status: applied.status });
  }

  if (applied.from && applied.from !== applied.email) {
    try {
      const { data: profile } = await admin
        .from("users")
        .select("first_name")
        .eq("id", result.userId)
        .maybeSingle();
      const fromEmail = (process.env.RESEND_FROM_EMAIL || "noreply@ffsahub.com").trim();
      await getResend().emails.send({
        from: `Fire & Fragrance SA <${fromEmail}>`,
        to: applied.from,
        subject: "Your FFSA Hub sign-in email has changed",
        html: emailChangeAppliedNoticeHtml({
          firstName: profile?.first_name || undefined,
          oldEmail: applied.from,
          newEmail: applied.email,
        }),
      });
    } catch {
      // The login email is already changed. Don't fail the confirmation
      // if the notice to the old address can't go out.
    }
  }

  return NextResponse.json({ ok: true, email: applied.email });
}
