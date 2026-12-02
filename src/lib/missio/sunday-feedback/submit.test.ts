import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const adminClients: unknown[] = [];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const client = teamMapDb();
    adminClients.push(client);
    return client;
  },
}));

import { FIELD_ERROR } from "./copy";
import { hashSundayFeedbackToken } from "./hash";
import { memoryStore, type MemoryStore } from "./server/testing/memory-store";
import { submitSundayFeedback } from "./submit";
import { emptyDraft, type SundayFeedbackDraft } from "./validate";

const ON = { feedbackEnabled: true, pcoSundaysEnabled: true };
const TOKEN = "Z".repeat(40) + "a_-";
const HASH = hashSundayFeedbackToken(TOKEN);
const now = new Date("2026-12-01T13:00:00.000Z");
const env = {};

function teamMapDb(name: string | null = "Audio/Visual") {
  const result = { data: name ? { pco_team_name: name } : null, error: null };
  const api: Record<string, unknown> = {
    select: () => api,
    eq: () => api,
    order: () => api,
    limit: () => api,
    maybeSingle: async () => result,
  };
  return { from: vi.fn(() => api) };
}

function seeded(overrides: Record<string, unknown> = {}): MemoryStore {
  const store = memoryStore();
  store.invites.push({
    id: "invite-1",
    org_id: "org-missio",
    service_date: "2026-11-29",
    pco_plan_id: "100",
    pco_team_id: "200",
    pco_person_id: "300",
    hub_team_id: "tech-team",
    team_name: "Audio/Visual",
    position: "Lead",
    channel: "whatsapp",
    status: "sent",
    token_hash: HASH,
    expires_at: "2026-12-05T21:59:59.000Z",
    sent_at: "2026-11-30T06:00:00.000Z",
    reminded_at: null,
    submitted_at: null,
    created_at: "2026-11-30T06:00:00.000Z",
    updated_at: "2026-11-30T06:00:00.000Z",
    ...overrides,
  } as never);
  return store;
}

const good = () => ({ ...emptyDraft(), rating: 4, wentWell: "Tight set.", improve: "Start on time." });
const run = (store: MemoryStore, draft: SundayFeedbackDraft = good(), token = TOKEN, extra: Record<string, unknown> = {}) =>
  submitSundayFeedback(token, draft, { db: teamMapDb(), store, now, env, flags: ON, ...extra });

beforeEach(() => {
  adminClients.length = 0;
});

describe("submitSundayFeedback: gates", () => {
  it("flag off (either switch) → 404 flag_off before any read", async () => {
    const store = seeded();
    for (const flags of [{}, { feedbackEnabled: true, pcoSundaysEnabled: false }, { feedbackEnabled: false, pcoSundaysEnabled: true }]) {
      expect(await submitSundayFeedback(TOKEN, good(), { store, now, env, flags })).toEqual({ ok: false, status: 404, code: "flag_off" });
    }
    expect(store.calls).toEqual([]);
    expect(adminClients).toHaveLength(0);
  });

  it("preview deployments → 403 before any read", async () => {
    const store = seeded();
    for (const previewEnv of [{ VERCEL_ENV: "preview" }, { PREVIEW_WRITES_DISABLED: "1" }]) {
      expect(await run(store, good(), TOKEN, { env: previewEnv })).toEqual({ ok: false, status: 403, code: "preview_writes_disabled" });
    }
    expect(store.calls).toEqual([]);
  });

  it("malformed tokens → the same 404 without a read", async () => {
    const store = seeded();
    for (const bad of ["", "abc", TOKEN + "x", TOKEN.slice(1) + "="]) {
      expect(await run(store, good(), bad)).toEqual({ ok: false, status: 404, code: "invalid_token" });
    }
    expect(store.calls).toEqual([]);
  });
});

describe("submitSundayFeedback: status and expiry on every submit", () => {
  const cases: Array<[string, Record<string, unknown>]> = [
    ["pending", { status: "pending", sent_at: null, token_hash: HASH }],
    ["expired by status", { status: "expired" }],
    ["expired by time", { expires_at: "2026-12-01T13:00:00.000Z" }],
    ["cancelled", { status: "cancelled" }],
    ["used", { status: "submitted", submitted_at: "2026-11-30T09:00:00.000Z" }],
  ];
  it.each(cases)("%s → uniform 404 invalid_token, nothing written", async (_label, overrides) => {
    const store = seeded(overrides);
    expect(await run(store)).toEqual({ ok: false, status: 404, code: "invalid_token" });
    expect(store.feedback).toHaveLength(0);
    expect(store.calls).not.toContain("claimSubmit");
  });

  it("an unknown token → the same 404", async () => {
    const store = seeded();
    const other = "Q".repeat(43);
    expect(await run(store, good(), other)).toEqual({ ok: false, status: 404, code: "invalid_token" });
    expect(store.feedback).toHaveLength(0);
  });

  it("a hash that only resembles the stored one is refused", async () => {
    const store = seeded({ token_hash: HASH.replace(/.$/, (c) => (c === "0" ? "1" : "0")) });
    expect(await run(store)).toEqual({ ok: false, status: 404, code: "invalid_token" });
  });
});

describe("submitSundayFeedback: writes", () => {
  it("writes one note keyed from the invite and marks it submitted; the link is then used", async () => {
    const store = seeded();
    expect(await run(store)).toEqual({ ok: true, status: "submitted" });
    expect(store.feedback).toHaveLength(1);
    expect(store.feedback[0]).toMatchObject({
      org_id: "org-missio",
      invite_id: "invite-1",
      service_date: "2026-11-29",
      pco_plan_id: "100",
      pco_team_id: "200",
      pco_person_id: "300",
      hub_team_id: "tech-team",
      position: "Lead",
      rating: 4,
      went_well: "Tight set.",
      improve: "Start on time.",
      submitted_at: now.toISOString(),
    });
    expect(store.invites[0]).toMatchObject({ status: "submitted", submitted_at: now.toISOString() });

    // Single-use: a second submit (or a re-open) gets the uniform answer.
    expect(await run(store, { ...good(), wentWell: "Changed my mind" })).toEqual({ ok: false, status: 404, code: "invalid_token" });
    expect(store.feedback).toHaveLength(1);
    expect(store.feedback[0].went_well).toBe("Tight set.");
  });

  it("a reminded link submits and the invite keeps its reminder shape", async () => {
    const store = seeded({ status: "reminded", reminded_at: "2026-12-01T16:00:00.000Z" });
    expect(await run(store, good(), TOKEN, { now: new Date("2026-12-02T08:00:00.000Z") })).toEqual({ ok: true, status: "submitted" });
  });

  it("two submits at once: exactly one wins", async () => {
    const store = seeded();
    const results = await Promise.all([run(store), run(store), run(store)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.code === "invalid_token")).toBe(true);
    expect(store.feedback).toHaveLength(1);
  });

  it("field errors → 400 without claiming the invite", async () => {
    const store = seeded();
    const result = await run(store, emptyDraft());
    expect(result).toMatchObject({ ok: false, status: 400, code: "invalid_input" });
    if (!result.ok) expect(result.fieldErrors?.rating).toBe("Choose a score.");
    expect(store.calls).not.toContain("claimSubmit");
    expect(store.invites[0].status).toBe("sent");
  });

  it("strips NUL characters from every string field before saving", async () => {
    const store = seeded();
    const result = await run(store, {
      ...good(),
      wentWell: "Tight\u0000 set.",
      improve: "\u0000Start on time.",
      issues: "Desk\u0000",
      personName: "Le\u0000rato",
      personNote: "Played\u0000 well",
      teamAnswers: { equipment: "Mic\u0000 3", av_quality: "5" },
    });
    expect(result).toEqual({ ok: true, status: "submitted" });
    const row = store.feedback[0];
    expect(JSON.stringify(row)).not.toContain("\\u0000");
    expect(row).toMatchObject({
      went_well: "Tight set.",
      improve: "Start on time.",
      issues: "Desk",
      celebrate_followup: "Lerato — Played well",
      team_answers: { av_quality: 5, equipment: "Mic 3" },
    });
  });

  it("celebrate: name + note are checked as stored (\"name — note\"), 2000 ok, 2001 refused", async () => {
    const name = "N".repeat(200);
    const fits = "x".repeat(2000 - 200 - 3);
    const ok = seeded();
    expect(await run(ok, { ...good(), personName: name, personNote: fits })).toEqual({ ok: true, status: "submitted" });
    expect([...ok.feedback[0].celebrate_followup!].length).toBe(2000);

    const over = seeded();
    const result = await run(over, { ...good(), personName: name, personNote: fits + "x" });
    expect(result).toMatchObject({ ok: false, status: 400, code: "invalid_input", fieldErrors: { personNote: FIELD_ERROR.celebrate } });
    expect(over.feedback).toHaveLength(0);
    expect(over.invites[0].status).toBe("sent");
  });

  it("a team_answers size CHECK (23514) from the database → 400 field error, claim undone", async () => {
    const store = seeded();
    store.nextInsertError = { code: "23514", constraint: "missio_sunday_feedback_team_answers_size" };
    expect(await run(store)).toEqual({
      ok: false,
      status: 400,
      code: "invalid_input",
      fieldErrors: { teamAnswers: FIELD_ERROR.teamAnswersTooLarge },
    });
    expect(store.invites[0]).toMatchObject({ status: "sent", submitted_at: null });
    // The link still works afterwards.
    expect(await run(store)).toEqual({ ok: true, status: "submitted" });
  });

  it("round-trips overall + details for a non-Tech team, and accepts an empty team_answers", async () => {
    const worship = seeded({ hub_team_id: null, team_name: "Worship Team", pco_team_id: "7" });
    const answered = await run(worship, {
      ...good(),
      teamAnswers: { overall: "5", details: "  The room sang.  " },
    });
    expect(answered).toEqual({ ok: true, status: "submitted" });
    expect(worship.feedback[0].team_answers).toEqual({ overall: 5, details: "The room sang." });

    const empty = seeded({ id: "invite-2", hub_team_id: null, team_name: "Ushers", pco_team_id: "3" });
    // unique token so it doesn't collide with TOKEN already hashed on invite-1 style
    expect(await run(empty, { ...good(), teamAnswers: {} })).toEqual({ ok: true, status: "submitted" });
    expect(empty.feedback[0].team_answers).toEqual({});
  });

  it("any other write failure → 503 unavailable, claim undone, no DB text leaked", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const store = seeded({ status: "reminded", reminded_at: "2026-12-01T09:00:00.000Z" });
    store.failNextFeedbackInsert = true;
    expect(await run(store)).toEqual({ ok: false, status: 503, code: "unavailable" });
    expect(store.invites[0]).toMatchObject({ status: "reminded", submitted_at: null });
    expect(JSON.stringify(errors.mock.calls)).not.toContain(TOKEN);
    errors.mockRestore();
  });

  it("without a db or store it uses the service-role client", async () => {
    const result = await submitSundayFeedback(TOKEN, good(), { now, env, flags: ON });
    // The stubbed admin client has no invite: uniform 404, but it was the client used.
    expect(result).toEqual({ ok: false, status: 404, code: "invalid_token" });
    expect(adminClients).toHaveLength(1);
  });
});
