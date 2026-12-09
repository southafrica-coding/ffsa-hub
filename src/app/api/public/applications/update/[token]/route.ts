import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { previewWriteRefusal } from "@/lib/preview-writes";
import { clientIp, getRateLimiter, retryAfterSeconds } from "@/lib/rate-limit";
import {
  type ApplicationAnswer,
  allowedQuestionIds,
  answersForEdit,
  changeRequestAccessError,
  flaggedSectionLabels,
  formatExpiry,
  hashChangeRequestToken,
  incomingAnswersTooLarge,
  isLockedAnswerQuestion,
  questionIsFlagged,
  sanitizeIncomingAnswers,
} from "@/lib/schools/change-requests";
import { resubmitChangeRequest } from "@/lib/schools/change-request-actions";
import {
  adminResubmitStore,
  applicantFirstName,
  displayName,
  loadSectionQuestions,
  loadUserName,
  sendResubmittedEmail,
} from "@/lib/schools/change-request-server";

type Ctx = { params: Promise<{ token: string }> };

function tokenHashFrom(raw: string | undefined): string | null {
  if (!raw || raw.length < 16 || raw.length > 128) return null;
  return hashChangeRequestToken(raw);
}

function accessResponse(code: "unknown_token" | "consumed" | "expired" | "closed") {
  const message =
    code === "expired"
      ? "This link has expired. Reply to the email and we'll send you a new one."
      : code === "consumed" || code === "closed"
        ? "This link is no longer open. If you need to update something else, wait for a new email from the school."
        : "This link is not valid.";
  return NextResponse.json({ error: message, code }, { status: code === "unknown_token" ? 404 : 409 });
}

async function rateLimited(request: Request) {
  const limit = await getRateLimiter().hit(`application-update:${clientIp(request)}`, {
    limit: 60,
    windowSeconds: 60,
  });
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many attempts. Wait a minute and try again." },
      { status: 429, headers: { "Retry-After": String(retryAfterSeconds(limit)) } }
    );
  }
  return null;
}

async function loadOpenRequest(token: string) {
  const hash = tokenHashFrom(token);
  if (!hash) return { error: "unknown_token" as const };
  const admin = createAdminClient();
  const store = adminResubmitStore(admin);
  const row = await store.loadByHash(hash);
  const access = changeRequestAccessError(row);
  if (access || !row) return { error: access ?? ("unknown_token" as const) };
  return { hash, admin, store, row };
}

export async function GET(request: Request, ctx: Ctx) {
  const limited = await rateLimited(request);
  if (limited) return limited;
  const { token } = await ctx.params;
  const loaded = await loadOpenRequest(token);
  if ("error" in loaded) return accessResponse(loaded.error ?? "unknown_token");

  const { admin, row } = loaded;
  const { data: application, error } = await admin
    .from("application_responses")
    .select("id, program_id, status, applicant_email, applicant_info, answers, users!application_responses_user_id_fkey(first_name, preferred_name), programs(name)")
    .eq("id", row.application_response_id)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!application) return accessResponse("unknown_token");

  const questions = await loadSectionQuestions(admin, row.program_id);
  const submitted = (application.answers as ApplicationAnswer[] | null) ?? [];
  const answers = answersForEdit(submitted, row.draft_answers);
  const requester = displayName(await loadUserName(admin, row.requested_by));
  const programName = Array.isArray(application.programs)
    ? application.programs[0]?.name ?? "this programme"
    : (application.programs as { name?: string } | null)?.name ?? "this programme";
  const sections = questions.filter((question) => question.type === "section_header");

  return NextResponse.json({
    application_id: application.id,
    program_name: programName,
    first_name: applicantFirstName(
      application.applicant_info as { first_name?: string | null } | null,
      (application.users as { first_name?: string | null; preferred_name?: string | null } | null) ?? null
    ),
    requester_name: requester,
    note: row.note,
    expires_at: row.expires_at,
    expires_label: formatExpiry(row.expires_at),
    section_ids: row.section_ids,
    section_labels: flaggedSectionLabels(sections, row.section_ids).map((item) => item.label),
    questions: questions.map((question) => ({
      id: question.id,
      label: question.label,
      type: question.type,
      sort_order: question.sort_order ?? 0,
      description: question.description ?? null,
      is_required: question.is_required ?? false,
      options: question.options ?? null,
      system_key: question.system_key ?? null,
      flagged: questionIsFlagged(questions, question.id, row.section_ids),
      locked: isLockedAnswerQuestion(question.id, question.label, question.system_key),
    })),
    answers,
  });
}

export async function PATCH(request: Request, ctx: Ctx) {
  const refusal = previewWriteRefusal();
  if (refusal) return NextResponse.json(refusal.body, { status: refusal.status });
  const limited = await rateLimited(request);
  if (limited) return limited;

  const { token } = await ctx.params;
  const loaded = await loadOpenRequest(token);
  if ("error" in loaded) return accessResponse(loaded.error ?? "unknown_token");

  let body: { answers?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  if (!Array.isArray(body.answers) || incomingAnswersTooLarge(body.answers)) {
    return NextResponse.json({ error: "answers is required" }, { status: 400 });
  }

  const questions = await loadSectionQuestions(loaded.admin, loaded.row.program_id);
  const existing = await loaded.store.loadAnswers(loaded.row.application_response_id);
  const draft = sanitizeIncomingAnswers(existing, body.answers as ApplicationAnswer[], {
    allowedQuestionIds: allowedQuestionIds(questions),
    questions,
    applicationId: loaded.row.application_response_id,
    programId: loaded.row.program_id,
  });
  // Table ships in migration 436; generated types will pick it up after apply.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const changeRequests = (loaded.admin as any).from("application_change_requests");
  const { error } = await changeRequests
    .update({ draft_answers: draft })
    .eq("id", loaded.row.id)
    .is("consumed_at", null)
    .is("superseded_at", null);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true, answers: draft });
}

export async function POST(request: Request, ctx: Ctx) {
  const refusal = previewWriteRefusal();
  if (refusal) return NextResponse.json(refusal.body, { status: refusal.status });
  const limited = await rateLimited(request);
  if (limited) return limited;

  const { token } = await ctx.params;
  const hash = tokenHashFrom(token);
  if (!hash) return accessResponse("unknown_token");

  let body: { answers?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  if (!Array.isArray(body.answers) || incomingAnswersTooLarge(body.answers)) {
    return NextResponse.json({ error: "answers is required" }, { status: 400 });
  }

  const admin = createAdminClient();
  const result = await resubmitChangeRequest(
    { tokenHash: hash, incomingAnswers: body.answers as ApplicationAnswer[] },
    adminResubmitStore(admin)
  );
  if (!result.ok) return accessResponse(result.code);

  const { data: application } = await admin
    .from("application_responses")
    .select("applicant_info, applicant_email, programs(name), users!application_responses_user_id_fkey(first_name, last_name, preferred_name)")
    .eq("id", result.applicationId)
    .maybeSingle();

  const staff = await loadUserName(admin, result.requestedBy);
  const programName = Array.isArray(application?.programs)
    ? application?.programs[0]?.name ?? "this programme"
    : (application?.programs as { name?: string } | null)?.name ?? "this programme";
  const info = application?.applicant_info as { first_name?: string; last_name?: string } | null;
  const applicantName =
    [info?.first_name, info?.last_name].filter(Boolean).join(" ").trim() ||
    displayName(
      (application?.users as {
        first_name?: string | null;
        last_name?: string | null;
        preferred_name?: string | null;
      } | null) ?? null
    );

  if (staff.email) {
    try {
      await sendResubmittedEmail({
        toEmail: staff.email,
        staffFirstName: staff.preferred_name || staff.first_name || "there",
        applicantName,
        programId: result.programId,
        programName,
        applicationId: result.applicationId,
      });
    } catch (err) {
      console.error("[change-requests] staff resubmit email failed", err);
    }
  }

  return NextResponse.json({ success: true, status: "resubmitted" });
}
