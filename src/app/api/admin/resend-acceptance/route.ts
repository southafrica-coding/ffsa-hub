import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { userCanManageProgram } from "@/lib/auth/check-schools-access";
import { resendAcceptanceEmail } from "@/lib/schools/resend-acceptance";
import { RESEND_ACCEPTANCE_STATUS, type ResendAcceptanceErrorCode } from "@/lib/schools/resend-acceptance-codes";

// Re-send the acceptance email itself, once per student, from applicant review.
// Never mints or sends a setup / invite link (Resend Invite does that). Only
// accepted applications; the same permission as the rest of applicant review
// (userCanManageProgram); a 10-minute double-send guard; one audit row.
// Errors are `{ error: code }` only (plus retryAfterSeconds on recently_sent).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const refuse = (code: ResendAcceptanceErrorCode, extra?: Record<string, unknown>) =>
  NextResponse.json({ error: code, ...extra }, { status: RESEND_ACCEPTANCE_STATUS[code] });

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user: authUser },
  } = await supabase.auth.getUser();
  if (!authUser) return refuse("unauthenticated");

  const body = await request.json().catch(() => null);
  const responseId = body && typeof body === "object" ? (body as { response_id?: unknown }).response_id : undefined;
  if (typeof responseId !== "string" || !UUID.test(responseId)) return refuse("invalid_request");

  let admin: ReturnType<typeof createAdminClient>;
  try {
    admin = createAdminClient();
  } catch {
    return refuse("server_error");
  }

  const { data: resp, error } = await admin
    .from("application_responses")
    .select("id, status, program_id")
    .eq("id", responseId)
    .maybeSingle();
  if (error) return refuse("server_error");
  if (!resp) return refuse("not_found");
  if (!(await userCanManageProgram(supabase, authUser.id, resp.program_id))) return refuse("forbidden");
  if (resp.status !== "accepted") return refuse("not_accepted");

  const result = await resendAcceptanceEmail(admin, { responseId, actorId: authUser.id });
  if (!result.ok) {
    return refuse(result.code, result.retryAfterSeconds === undefined ? undefined : { retryAfterSeconds: result.retryAfterSeconds });
  }
  return NextResponse.json({ success: true, email: result.email });
}
