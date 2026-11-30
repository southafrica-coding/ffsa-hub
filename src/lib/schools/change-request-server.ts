import { createAdminClient } from "@/lib/supabase/admin";
import { sendTransactional } from "@/lib/email/send-transactional";
import { resolveProgramEmail } from "@/lib/email/render-program-email";
import { applicationChangesRequestedEmailHtml } from "@/lib/email/templates/application-changes-requested";
import { applicationResubmittedEmailHtml } from "@/lib/email/templates/application-resubmitted";
import {
  type ApplicationAnswer,
  type ChangeRequestRow,
  type FormSectionQuestion,
  changesRequestedEmailGuarantees,
  flaggedSectionLabels,
  hashChangeRequestToken,
  updateUrl,
} from "@/lib/schools/change-requests";
import {
  issueOrResendChangeRequest,
  resubmitChangeRequest,
  type IssueChangeRequestStore,
  type NewChangeRequest,
  type ResubmitStore,
} from "@/lib/schools/change-request-actions";

export function hubSiteUrl(): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "https://www.ffsahub.com"
  ).replace(/\/$/, "");
}

export function displayName(user: {
  first_name?: string | null;
  last_name?: string | null;
  preferred_name?: string | null;
} | null): string {
  if (!user) return "The team";
  const preferred = user.preferred_name?.trim();
  if (preferred) return preferred;
  const parts = [user.first_name, user.last_name].filter(Boolean);
  return parts.join(" ").trim() || "The team";
}

export function applicantFirstName(
  info: { first_name?: string | null } | null | undefined,
  user: { first_name?: string | null; preferred_name?: string | null } | null | undefined
): string {
  return (
    info?.first_name?.trim() ||
    user?.preferred_name?.trim() ||
    user?.first_name?.trim() ||
    "there"
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ChangeRequestAdmin = any;
type Admin = ChangeRequestAdmin;

function asRequestRow(data: Record<string, unknown>): ChangeRequestRow {
  return {
    id: String(data.id),
    application_response_id: String(data.application_response_id),
    program_id: String(data.program_id),
    requested_by: String(data.requested_by),
    note: String(data.note),
    section_ids: Array.isArray(data.section_ids) ? (data.section_ids as string[]) : [],
    token_hash: String(data.token_hash),
    expires_at: String(data.expires_at),
    consumed_at: (data.consumed_at as string | null) ?? null,
    superseded_at: (data.superseded_at as string | null) ?? null,
    previous_status: (data.previous_status as string | null) ?? null,
    draft_answers: (data.draft_answers as ApplicationAnswer[] | null) ?? null,
    created_at: String(data.created_at),
  };
}

export function adminIssueStore(admin: Admin): IssueChangeRequestStore {
  return {
    async findOpen(applicationId) {
      const { data, error } = await admin
        .from("application_change_requests")
        .select(
          "id, application_response_id, program_id, requested_by, note, section_ids, token_hash, expires_at, consumed_at, superseded_at, previous_status, draft_answers, created_at"
        )
        .eq("application_response_id", applicationId)
        .is("consumed_at", null)
        .is("superseded_at", null)
        .order("created_at", { ascending: false })
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data ? asRequestRow(data) : null;
    },
    async insert(next: NewChangeRequest, tokenHash: string) {
      const { data, error } = await admin
        .from("application_change_requests")
        .insert({
          application_response_id: next.application_response_id,
          program_id: next.program_id,
          requested_by: next.requested_by,
          note: next.note,
          section_ids: next.section_ids,
          token_hash: tokenHash,
          expires_at: next.expires_at,
          previous_status: next.previous_status,
        })
        .select(
          "id, application_response_id, program_id, requested_by, note, section_ids, token_hash, expires_at, consumed_at, superseded_at, previous_status, draft_answers, created_at"
        )
        .single();
      if (error || !data) throw new Error(error?.message ?? "Could not save the request.");
      return asRequestRow(data);
    },
    async rotate(id, patch) {
      const { data, error } = await admin
        .from("application_change_requests")
        .update({
          token_hash: patch.token_hash,
          expires_at: patch.expires_at,
          note: patch.note,
          section_ids: patch.section_ids,
          requested_by: patch.requested_by,
        })
        .eq("id", id)
        .select(
          "id, application_response_id, program_id, requested_by, note, section_ids, token_hash, expires_at, consumed_at, superseded_at, previous_status, draft_answers, created_at"
        )
        .single();
      if (error || !data) throw new Error(error?.message ?? "Could not update the request.");
      return asRequestRow(data);
    },
    async supersede(id, at) {
      const { error } = await admin
        .from("application_change_requests")
        .update({ superseded_at: at })
        .eq("id", id);
      if (error) throw new Error(error.message);
    },
    async setStatus(applicationId, status, expectedCurrentStatus) {
      const { data, error } = await admin
        .from("application_responses")
        .update({ status })
        .eq("id", applicationId)
        .eq("status", expectedCurrentStatus)
        .select("id")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) throw new Error("status_changed");
    },
  };
}

export function adminResubmitStore(admin: Admin): ResubmitStore {
  return {
    async loadByHash(tokenHash) {
      const { data, error } = await admin
        .from("application_change_requests")
        .select(
          "id, application_response_id, program_id, requested_by, note, section_ids, token_hash, expires_at, consumed_at, superseded_at, previous_status, draft_answers, created_at"
        )
        .eq("token_hash", tokenHash)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data ? asRequestRow(data) : null;
    },
    async loadAnswers(applicationId) {
      const { data, error } = await admin
        .from("application_responses")
        .select("answers")
        .eq("id", applicationId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return (data?.answers as ApplicationAnswer[] | null) ?? [];
    },
    async loadQuestions(programId) {
      return loadSectionQuestions(admin, programId);
    },
    async resubmitAtomic(tokenHash, answers) {
      const { data, error } = await admin.rpc("resubmit_application_changes", {
        p_token_hash: tokenHash,
        p_answers: answers,
      });
      if (error) return { ok: false, error: error.message };
      const payload = data as {
        ok?: boolean;
        error?: string;
        application_id?: string;
        program_id?: string;
        requested_by?: string;
      } | null;
      if (!payload?.ok) return { ok: false, error: payload?.error ?? "unknown_token" };
      return {
        ok: true,
        application_id: payload.application_id as string,
        program_id: payload.program_id as string,
        requested_by: payload.requested_by as string,
      };
    },
  };
}

export async function listChangeRequests(admin: Admin, applicationId: string): Promise<ChangeRequestRow[]> {
  const { data, error } = await admin
    .from("application_change_requests")
    .select(
      "id, application_response_id, program_id, requested_by, note, section_ids, token_hash, expires_at, consumed_at, superseded_at, previous_status, draft_answers, created_at"
    )
    .eq("application_response_id", applicationId)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((item: Record<string, unknown>) => asRequestRow(item));
}

export async function loadSectionQuestions(admin: Admin, programId: string): Promise<FormSectionQuestion[]> {
  const { data, error } = await admin
    .from("application_questions")
    .select("id, label, type, sort_order, description, is_required, options, system_key")
    .eq("program_id", programId)
    .order("sort_order", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as FormSectionQuestion[];
}

export async function loadUserName(
  admin: Admin,
  userId: string
): Promise<{ first_name: string | null; last_name: string | null; preferred_name: string | null; email: string | null }> {
  const { data } = await admin
    .from("users")
    .select("first_name, last_name, preferred_name, email")
    .eq("id", userId)
    .maybeSingle();
  return {
    first_name: data?.first_name ?? null,
    last_name: data?.last_name ?? null,
    preferred_name: data?.preferred_name ?? null,
    email: data?.email ?? null,
  };
}

export async function sendChangesRequestedEmail(input: {
  toEmail: string;
  firstName: string;
  programId: string;
  programName: string;
  requesterName: string;
  note: string;
  sectionLabels: string[];
  rawToken: string;
  expiresAt: string;
  applicationId: string;
}): Promise<{ emailed: boolean; skipped: boolean; messageId: string | null }> {
  const siteUrl = hubSiteUrl();
  const update = updateUrl(siteUrl, input.rawToken);
  const expiresAt = new Date(input.expiresAt);
  const defaultHtml = applicationChangesRequestedEmailHtml({
    firstName: input.firstName,
    programName: input.programName,
    requesterName: input.requesterName,
    note: input.note,
    sectionLabels: input.sectionLabels,
    updateUrl: update,
    expiresAt,
    siteUrl,
  });
  const defaultSubject = `Please update your ${input.programName} application`;
  const guaranteed = changesRequestedEmailGuarantees({ updateUrl: update, expiresAt });
  const admin = createAdminClient();
  const resolved = await resolveProgramEmail(
    admin,
    input.programId,
    "application_changes_requested",
    { subject: defaultSubject, html: defaultHtml },
    {
      values: { first_name: input.firstName, program_name: input.programName },
      cta: guaranteed.cta,
      notice: guaranteed.notice,
      siteUrl,
    }
  );
  if (resolved.skip) return { emailed: false, skipped: true, messageId: null };
  const sent = await sendTransactional({
    to: input.toEmail,
    sourceType: "school_application",
    sourceId: input.applicationId,
    subject: resolved.subject,
    html: resolved.html,
    category: "application_changes_requested",
    programDocuments: { programId: input.programId, emailType: "application_changes_requested" },
    reason: "The school asked this applicant to update their application.",
  });
  return {
    emailed: sent.ok === true,
    skipped: false,
    messageId: sent.ok === true ? sent.id : null,
  };
}

export async function sendResubmittedEmail(input: {
  toEmail: string;
  staffFirstName: string;
  applicantName: string;
  programId: string;
  programName: string;
  applicationId: string;
}): Promise<void> {
  const siteUrl = hubSiteUrl();
  const html = applicationResubmittedEmailHtml({
    staffFirstName: input.staffFirstName,
    applicantName: input.applicantName,
    programName: input.programName,
    reviewUrl: `${siteUrl}/schools/${input.programId}`,
    siteUrl,
  });
  await sendTransactional({
    to: input.toEmail,
    sourceType: "school_application",
    sourceId: input.applicationId,
    subject: `${input.applicantName} resubmitted their ${input.programName} application`,
    html,
    category: "application_resubmitted",
    reason: "The applicant sent their application back in after a change request.",
  });
}

export async function issueAndEmail(input: {
  applicationId: string;
  programId: string;
  programName: string;
  status: string;
  actorId: string;
  note: string;
  sectionIds: string[];
  confirm: boolean;
  applicantEmail: string;
  applicantFirstName: string;
  requesterName: string;
  sectionQuestions: FormSectionQuestion[];
}): Promise<
  | { ok: true; rotated: boolean; emailed: boolean; skipped: boolean; expiresAt: string }
  | { ok: false; code: "confirm_required" | "accepted_blocked" | "status_changed" }
> {
  const admin: Admin = createAdminClient();
  let issued: Awaited<ReturnType<typeof issueOrResendChangeRequest>>;
  try {
    issued = await issueOrResendChangeRequest(
      {
        applicationId: input.applicationId,
        programId: input.programId,
        status: input.status,
        actorId: input.actorId,
        note: input.note,
        sectionIds: input.sectionIds,
        confirm: input.confirm,
      },
      adminIssueStore(admin)
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/23505|duplicate key/i.test(message)) {
      const unique = new Error("already_sent");
      unique.name = "AlreadySentError";
      throw unique;
    }
    throw err;
  }
  if (!issued.ok) return issued;
  const labels = flaggedSectionLabels(input.sectionQuestions, issued.row.section_ids).map(
    (item) => item.label
  );
  const emailed = await sendChangesRequestedEmail({
    toEmail: input.applicantEmail,
    firstName: input.applicantFirstName,
    programId: input.programId,
    programName: input.programName,
    requesterName: input.requesterName,
    note: issued.row.note,
    sectionLabels: labels,
    rawToken: issued.rawToken,
    expiresAt: issued.row.expires_at,
    applicationId: input.applicationId,
  });
  if (emailed.messageId) {
    await admin
      .from("application_change_requests")
      .update({ email_message_id: emailed.messageId })
      .eq("id", issued.row.id);
  }
  return {
    ok: true,
    rotated: issued.rotated,
    emailed: emailed.emailed,
    skipped: emailed.skipped,
    expiresAt: issued.row.expires_at,
  };
}

export { hashChangeRequestToken, resubmitChangeRequest };
