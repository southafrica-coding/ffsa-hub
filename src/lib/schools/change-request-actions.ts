import {
  type ApplicationAnswer,
  type FormSectionQuestion,
  type ChangeRequestRow,
  allowedQuestionIds,
  changeRequestAccessError,
  changeRequestExpiry,
  createChangeRequestToken,
  isOpenChangeRequest,
  sanitizeIncomingAnswers,
  sendBackIsBlocked,
  sendBackNeedsConfirm,
} from "./change-requests";

export type IssueChangeRequestInput = {
  applicationId: string;
  programId: string;
  status: string;
  actorId: string;
  note: string;
  sectionIds: string[];
  confirm: boolean;
  now?: Date;
};

export type IssueChangeRequestStore = {
  findOpen(applicationId: string): Promise<ChangeRequestRow | null>;
  insert(row: NewChangeRequest, tokenHash: string): Promise<ChangeRequestRow>;
  rotate(
    id: string,
    patch: {
      token_hash: string;
      expires_at: string;
      note: string;
      section_ids: string[];
      requested_by: string;
    }
  ): Promise<ChangeRequestRow>;
  supersede(id: string, at: string): Promise<void>;
  setStatus(
    applicationId: string,
    status: "changes_requested",
    expectedCurrentStatus: string
  ): Promise<void>;
};

export type NewChangeRequest = {
  application_response_id: string;
  program_id: string;
  requested_by: string;
  note: string;
  section_ids: string[];
  expires_at: string;
  previous_status: string | null;
};

export type IssueChangeRequestResult =
  | { ok: true; rawToken: string; row: ChangeRequestRow; rotated: boolean }
  | { ok: false; code: "confirm_required" | "accepted_blocked" | "status_changed" };

export async function issueOrResendChangeRequest(
  input: IssueChangeRequestInput,
  store: IssueChangeRequestStore
): Promise<IssueChangeRequestResult> {
  if (sendBackIsBlocked(input.status)) {
    return { ok: false, code: "accepted_blocked" };
  }
  if (sendBackNeedsConfirm(input.status) && input.confirm !== true) {
    return { ok: false, code: "confirm_required" };
  }

  const now = input.now ?? new Date();
  const token = createChangeRequestToken();
  const expiresAt = changeRequestExpiry(now).toISOString();
  const open = await store.findOpen(input.applicationId);

  if (open && isOpenChangeRequest(open, now)) {
    const row = await store.rotate(open.id, {
      token_hash: token.hash,
      expires_at: expiresAt,
      note: input.note,
      section_ids: input.sectionIds,
      requested_by: input.actorId,
    });
    return finishIssue(store, input, token.raw, row, true, now);
  }

  if (open && !open.consumed_at && !open.superseded_at) {
    await store.supersede(open.id, now.toISOString());
  }

  const row = await store.insert(
    {
      application_response_id: input.applicationId,
      program_id: input.programId,
      requested_by: input.actorId,
      note: input.note,
      section_ids: input.sectionIds,
      expires_at: expiresAt,
      previous_status: input.status,
    },
    token.hash
  );
  return finishIssue(store, input, token.raw, row, false, now);
}

async function finishIssue(
  store: IssueChangeRequestStore,
  input: IssueChangeRequestInput,
  rawToken: string,
  row: ChangeRequestRow,
  rotated: boolean,
  now: Date
): Promise<IssueChangeRequestResult> {
  try {
    await store.setStatus(input.applicationId, "changes_requested", input.status);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message === "status_changed") {
      await store.supersede(row.id, now.toISOString());
      return { ok: false, code: "status_changed" };
    }
    throw err;
  }
  return { ok: true, rawToken, row, rotated };
}

export type ResubmitStore = {
  loadByHash(tokenHash: string): Promise<ChangeRequestRow | null>;
  loadAnswers(applicationId: string): Promise<ApplicationAnswer[]>;
  loadQuestions(programId: string): Promise<readonly FormSectionQuestion[]>;
  resubmitAtomic(tokenHash: string, answers: ApplicationAnswer[]): Promise<
    | { ok: true; application_id: string; program_id: string; requested_by: string }
    | { ok: false; error: string }
  >;
};

export async function resubmitChangeRequest(
  input: {
    tokenHash: string;
    incomingAnswers: ApplicationAnswer[];
    now?: Date;
  },
  store: ResubmitStore
): Promise<
  | {
      ok: true;
      applicationId: string;
      programId: string;
      requestedBy: string;
      answers: ApplicationAnswer[];
    }
  | { ok: false; code: "unknown_token" | "consumed" | "expired" | "closed" }
> {
  const now = input.now ?? new Date();
  const row = await store.loadByHash(input.tokenHash);
  const access = changeRequestAccessError(row, now);
  if (access || !row) return { ok: false, code: access ?? "unknown_token" };

  const existing = await store.loadAnswers(row.application_response_id);
  const questions = await store.loadQuestions(row.program_id);
  const answers = sanitizeIncomingAnswers(existing, input.incomingAnswers, {
    allowedQuestionIds: allowedQuestionIds(questions),
    questions,
    applicationId: row.application_response_id,
    programId: row.program_id,
  });
  const written = await store.resubmitAtomic(input.tokenHash, answers);
  if (!written.ok) {
    const code =
      written.error === "consumed" ||
      written.error === "expired" ||
      written.error === "unknown_token" ||
      written.error === "closed"
        ? written.error
        : "unknown_token";
    return { ok: false, code };
  }
  return {
    ok: true,
    applicationId: written.application_id,
    programId: written.program_id,
    requestedBy: written.requested_by,
    answers,
  };
}
