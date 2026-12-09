import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { previewWriteRefusal } from "@/lib/preview-writes";
import { userCanReadApplication } from "@/lib/auth/application-expiry";
import { userCanRequestApplicationChanges } from "@/lib/schools/change-request-access";
import {
  filterValidSectionIds,
  formatExpiry,
  isOpenChangeRequest,
  normalizeNote,
  normalizeSectionIds,
  sendBackIsBlocked,
  sendBackNeedsConfirm,
} from "@/lib/schools/change-requests";
import {
  applicantFirstName,
  displayName,
  issueAndEmail,
  listChangeRequests,
  loadSectionQuestions,
  loadUserName,
} from "@/lib/schools/change-request-server";

const HISTORY_SELECT_LIMIT = 20;

function accessRefused(ok: boolean) {
  return NextResponse.json({ error: "Not authorized" }, { status: ok ? 200 : 403 });
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const responseId = new URL(request.url).searchParams.get("response_id");
  if (!responseId) {
    return NextResponse.json({ error: "response_id is required" }, { status: 400 });
  }

  // RLS: school scope, active account, and the 6-month archive lock.
  // Check before the admin read so a missing vs existing row is not leaked as 404.
  if (!(await userCanReadApplication(supabase, responseId))) {
    return accessRefused(false);
  }

  const admin = createAdminClient();
  const { data: application, error } = await admin
    .from("application_responses")
    .select("id, program_id, status, applicant_email, applicant_info, user_id, assigned_staff_id, programs(name)")
    .eq("id", responseId)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!application) return NextResponse.json({ error: "Application not found" }, { status: 404 });
  if (!(await userCanRequestApplicationChanges(supabase, user.id, application))) {
    return accessRefused(false);
  }

  const [questions, requests] = await Promise.all([
    loadSectionQuestions(admin, application.program_id),
    listChangeRequests(admin, responseId),
  ]);
  const sections = questions.filter((question) => question.type === "section_header");
  const requesterIds = [...new Set(requests.map((item) => item.requested_by))];
  const names = new Map<string, string>();
  await Promise.all(
    requesterIds.map(async (id) => {
      names.set(id, displayName(await loadUserName(admin, id)));
    })
  );

  const history = requests.slice(0, HISTORY_SELECT_LIMIT).map((item) => ({
    id: item.id,
    note: item.note,
    section_ids: item.section_ids,
    section_labels: sections
      .filter((section) => item.section_ids.includes(section.id))
      .map((section) => section.label),
    requested_by: item.requested_by,
    requested_by_name: names.get(item.requested_by) ?? "The team",
    created_at: item.created_at,
    expires_at: item.expires_at,
    expires_label: formatExpiry(item.expires_at),
    consumed_at: item.consumed_at,
    superseded_at: item.superseded_at,
    open: isOpenChangeRequest(item),
  }));

  return NextResponse.json({
    status: application.status,
    needs_confirm: sendBackNeedsConfirm(application.status),
    sections: sections.map((section) => ({ id: section.id, label: section.label })),
    questions,
    history,
  });
}

export async function POST(request: Request) {
  const refusal = previewWriteRefusal();
  if (refusal) return NextResponse.json(refusal.body, { status: refusal.status });

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  let body: {
    response_id?: string;
    note?: unknown;
    section_ids?: unknown;
    confirm?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const responseId = body.response_id;
  if (!responseId) {
    return NextResponse.json({ error: "response_id is required" }, { status: 400 });
  }

  if (!(await userCanReadApplication(supabase, responseId))) {
    return NextResponse.json({ error: "Not authorized" }, { status: 403 });
  }

  const note = normalizeNote(body.note);
  if (!note) {
    return NextResponse.json(
      { error: "Write a short note so the applicant knows what to change." },
      { status: 400 }
    );
  }
  const sectionIds = normalizeSectionIds(body.section_ids);
  if (sectionIds == null) {
    return NextResponse.json({ error: "Those sections are not valid." }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: application, error } = await admin
    .from("application_responses")
    .select("id, program_id, status, applicant_email, applicant_info, user_id, assigned_staff_id, users!application_responses_user_id_fkey(first_name, preferred_name), programs(name)")
    .eq("id", responseId)
    .maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!application) return NextResponse.json({ error: "Application not found" }, { status: 404 });
  if (!(await userCanRequestApplicationChanges(supabase, user.id, application))) {
    return NextResponse.json({ error: "Not authorized" }, { status: 403 });
  }

  const applicantEmail = application.applicant_email?.trim();
  if (!applicantEmail) {
    return NextResponse.json(
      { error: "This application has no email address to write to." },
      { status: 400 }
    );
  }

  const questions = await loadSectionQuestions(admin, application.program_id);
  const validSections = filterValidSectionIds(sectionIds, questions);
  if (sendBackIsBlocked(application.status)) {
    return NextResponse.json(
      {
        error: "This applicant is already accepted. Sending the application back would leave their enrolment in place.",
        code: "accepted_blocked",
      },
      { status: 409 }
    );
  }
  const confirm = body.confirm === true;
  if (sendBackNeedsConfirm(application.status) && !confirm) {
    return NextResponse.json(
      {
        error:
          "This application already has a decision. Send it back anyway? The applicant will be asked to make changes.",
        code: "confirm_required",
      },
      { status: 409 }
    );
  }

  const requester = displayName(await loadUserName(admin, user.id));
  const programs = application.programs as { name?: string } | { name?: string }[] | null;
  const programName = Array.isArray(programs)
    ? programs[0]?.name ?? "this programme"
    : programs?.name ?? "this programme";

  try {
    const result = await issueAndEmail({
      applicationId: application.id,
      programId: application.program_id,
      programName,
      status: application.status,
      actorId: user.id,
      note,
      sectionIds: validSections,
      confirm,
      applicantEmail,
      applicantFirstName: applicantFirstName(
        application.applicant_info as { first_name?: string | null } | null,
        (application.users as { first_name?: string | null; preferred_name?: string | null } | null) ??
          null
      ),
      requesterName: requester,
      sectionQuestions: questions,
    });
    if (!result.ok) {
      if (result.code === "accepted_blocked") {
        return NextResponse.json(
          {
            error:
              "This applicant is already accepted. Sending the application back would leave their enrolment in place.",
            code: "accepted_blocked",
          },
          { status: 409 }
        );
      }
      if (result.code === "status_changed") {
        return NextResponse.json(
          {
            error: "This application was updated by someone else. Refresh and try again.",
            code: "status_changed",
          },
          { status: 409 }
        );
      }
      return NextResponse.json(
        {
          error:
            "This application already has a decision. Send it back anyway? The applicant will be asked to make changes.",
          code: "confirm_required",
        },
        { status: 409 }
      );
    }
    return NextResponse.json({
      success: true,
      rotated: result.rotated,
      emailed: result.emailed,
      skipped: result.skipped,
      expires_at: result.expiresAt,
      expires_label: formatExpiry(result.expiresAt),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not send the request.";
    if (message === "already_sent" || /23505|duplicate key/i.test(message)) {
      return NextResponse.json(
        { error: "This request was already sent. Refresh and try again.", code: "already_sent" },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
