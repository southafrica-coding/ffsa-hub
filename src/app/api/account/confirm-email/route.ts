import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyEmailChangeToken } from "@/lib/tokens/email-change";
import { applyConfirmedEmailChange } from "@/lib/users/apply-email-change";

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

  const applied = await applyConfirmedEmailChange(createAdminClient(), {
    userId: result.userId,
    newEmail: result.newEmail,
  });
  if (!applied.ok) {
    return NextResponse.json({ error: applied.error }, { status: applied.status });
  }

  return NextResponse.json({ ok: true, email: applied.email });
}
