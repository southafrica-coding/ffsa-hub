import { describe, expect, it } from "vitest";
import {
  hashChangeRequestToken,
  type ApplicationAnswer,
  type ChangeRequestRow,
} from "./change-requests";
import {
  issueOrResendChangeRequest,
  resubmitChangeRequest,
  type IssueChangeRequestStore,
  type NewChangeRequest,
  type ResubmitStore,
} from "./change-request-actions";

const APP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PROG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const STAFF = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const NOW = new Date("2026-11-30T09:20:00.000Z");

function row(partial: Partial<ChangeRequestRow> & Pick<ChangeRequestRow, "token_hash">): ChangeRequestRow {
  return {
    id: partial.id ?? "req-1",
    application_response_id: APP,
    program_id: PROG,
    requested_by: partial.requested_by ?? STAFF,
    note: partial.note ?? "Please update the photo.",
    section_ids: partial.section_ids ?? [],
    token_hash: partial.token_hash,
    expires_at: partial.expires_at ?? "2026-12-14T09:20:00.000Z",
    consumed_at: partial.consumed_at ?? null,
    superseded_at: partial.superseded_at ?? null,
    previous_status: partial.previous_status ?? "references_received",
    draft_answers: partial.draft_answers ?? null,
    created_at: partial.created_at ?? NOW.toISOString(),
  };
}

function memoryIssueStore(seed: ChangeRequestRow[] = []) {
  const rows = [...seed];
  const store: IssueChangeRequestStore & { rows: ChangeRequestRow[]; status: string } = {
    rows,
    status: "references_received",
    async findOpen(applicationId) {
      return (
        rows.find(
          (item) =>
            item.application_response_id === applicationId &&
            !item.consumed_at &&
            !item.superseded_at
        ) ?? null
      );
    },
    async insert(next: NewChangeRequest, tokenHash: string) {
      const created = row({
        id: `req-${rows.length + 1}`,
        token_hash: tokenHash,
        note: next.note,
        section_ids: next.section_ids,
        expires_at: next.expires_at,
        previous_status: next.previous_status,
        requested_by: next.requested_by,
      });
      rows.push(created);
      return created;
    },
    async rotate(id, patch) {
      const current = rows.find((item) => item.id === id);
      if (!current) throw new Error("missing");
      Object.assign(current, patch);
      return current;
    },
    async supersede(id, at) {
      const current = rows.find((item) => item.id === id);
      if (current) current.superseded_at = at;
    },
    async setStatus(_applicationId, status, expectedCurrentStatus) {
      if (store.status !== expectedCurrentStatus) throw new Error("status_changed");
      store.status = status;
    },
  };
  return store;
}

describe("issue or resend", () => {
  it("creates a hashed token, sets changes_requested, and keeps only one open request", async () => {
    const store = memoryIssueStore();
    const first = await issueOrResendChangeRequest(
      {
        applicationId: APP,
        programId: PROG,
        status: "references_received",
        actorId: STAFF,
        note: "Please update the photo.",
        sectionIds: [],
        confirm: false,
        now: NOW,
      },
      store
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.rotated).toBe(false);
    expect(store.status).toBe("changes_requested");
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0].token_hash).toBe(hashChangeRequestToken(first.rawToken));
    expect(store.rows[0].token_hash).not.toBe(first.rawToken);

    const again = await issueOrResendChangeRequest(
      {
        applicationId: APP,
        programId: PROG,
        status: "changes_requested",
        actorId: STAFF,
        note: "Still need a clearer photo.",
        sectionIds: [],
        confirm: false,
        now: NOW,
      },
      store
    );
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.rotated).toBe(true);
    expect(store.rows).toHaveLength(1);
    expect(again.rawToken).not.toBe(first.rawToken);
    expect(store.rows[0].token_hash).toBe(hashChangeRequestToken(again.rawToken));
    expect(store.rows[0].token_hash).not.toBe(hashChangeRequestToken(first.rawToken));
    expect(store.rows[0].note).toBe("Still need a clearer photo.");
  });

  it("refuses to send an accepted application back", async () => {
    const store = memoryIssueStore();
    const blocked = await issueOrResendChangeRequest(
      {
        applicationId: APP,
        programId: PROG,
        status: "accepted",
        actorId: STAFF,
        note: "Please fix this.",
        sectionIds: [],
        confirm: true,
        now: NOW,
      },
      store
    );
    expect(blocked).toEqual({ ok: false, code: "accepted_blocked" });
    expect(store.rows).toHaveLength(0);
  });

  it("requires confirm from a rejected application, then allows the send", async () => {
    const store = memoryIssueStore();
    store.status = "rejected";
    const blocked = await issueOrResendChangeRequest(
      {
        applicationId: APP,
        programId: PROG,
        status: "rejected",
        actorId: STAFF,
        note: "Please fix this.",
        sectionIds: [],
        confirm: false,
        now: NOW,
      },
      store
    );
    expect(blocked).toEqual({ ok: false, code: "confirm_required" });
    expect(store.rows).toHaveLength(0);

    const allowed = await issueOrResendChangeRequest(
      {
        applicationId: APP,
        programId: PROG,
        status: "rejected",
        actorId: STAFF,
        note: "Please fix this.",
        sectionIds: [],
        confirm: true,
        now: NOW,
      },
      store
    );
    expect(allowed.ok).toBe(true);
    expect(store.rows).toHaveLength(1);
  });

  it("does not overwrite a concurrent accept when setting changes_requested", async () => {
    const store = memoryIssueStore();
    store.status = "accepted";
    const result = await issueOrResendChangeRequest(
      {
        applicationId: APP,
        programId: PROG,
        status: "references_received",
        actorId: STAFF,
        note: "Please fix this.",
        sectionIds: [],
        confirm: false,
        now: NOW,
      },
      store
    );
    expect(result).toEqual({ ok: false, code: "status_changed" });
    expect(store.status).toBe("accepted");
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0].superseded_at).toBe(NOW.toISOString());
  });
});

describe("resubmit", () => {
  const existing: ApplicationAnswer[] = [
    { question_id: "email", question_label: "Email", answer: "thandi.mokoena@gmail.com" },
    { question_id: "church", question_label: "Current church", answer: "Thin answer" },
  ];

  it("writes merged answers, sets resubmitted, consumes the token, and rejects a second use", async () => {
    const tokenHash = hashChangeRequestToken("raw-token");
    const open = row({ token_hash: tokenHash });
    let atomicCalls = 0;
    let consumed = false;
    const store: ResubmitStore = {
      async loadByHash(hash) {
        if (hash !== tokenHash) return null;
        return consumed ? { ...open, consumed_at: NOW.toISOString() } : open;
      },
      async loadAnswers() {
        return existing;
      },
      async loadQuestions() {
        return [
          { id: "email", label: "Email", type: "email", system_key: "email" },
          { id: "church", label: "Current church", type: "short_text", system_key: null },
        ];
      },
      async resubmitAtomic(hash, answers) {
        atomicCalls += 1;
        if (hash !== tokenHash) return { ok: false, error: "unknown_token" };
        if (consumed) return { ok: false, error: "consumed" };
        consumed = true;
        expect(answers.find((item) => item.question_id === "email")?.answer).toBe(
          "thandi.mokoena@gmail.com"
        );
        expect(answers.find((item) => item.question_id === "church")?.answer).toBe(
          "Hillsong Cape Town, since 2023."
        );
        return { ok: true, application_id: APP, program_id: PROG, requested_by: STAFF };
      },
    };

    const first = await resubmitChangeRequest(
      {
        tokenHash,
        incomingAnswers: [
          { question_id: "email", question_label: "Email", answer: "other@x.com" },
          { question_id: "church", question_label: "Current church", answer: "Hillsong Cape Town, since 2023." },
        ],
        now: NOW,
      },
      store
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.requestedBy).toBe(STAFF);
    expect(atomicCalls).toBe(1);

    const second = await resubmitChangeRequest(
      {
        tokenHash,
        incomingAnswers: existing,
        now: NOW,
      },
      store
    );
    expect(second).toEqual({ ok: false, code: "consumed" });
  });

  it("does not resubmit a token from application A against application B", async () => {
    const store: ResubmitStore = {
      async loadByHash() {
        return null;
      },
      async loadAnswers() {
        throw new Error("should not load another application's answers");
      },
      async loadQuestions() {
        throw new Error("should not load questions");
      },
      async resubmitAtomic() {
        throw new Error("should not write");
      },
    };
    const result = await resubmitChangeRequest(
      { tokenHash: hashChangeRequestToken("token-for-b"), incomingAnswers: [], now: NOW },
      store
    );
    expect(result).toEqual({ ok: false, code: "unknown_token" });
  });
});
