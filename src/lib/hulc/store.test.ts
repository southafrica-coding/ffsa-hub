import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeQuery, type FakeResult } from "@/lib/testing/fake-supabase";
import {
  addNightHost,
  assignOwner,
  attachHeldCapture,
  confirmReconnect,
  listNightHeldCaptures,
  addNightCount,
  capturePerson,
  findLiveGrant,
  findUserByEmailPattern,
  linkPersonContact,
  listReconnectRequests,
  listHostNightPeople,
  logAccess,
  readAcceptance,
  currentAgreementVersion,
  readConnectCard,
  readNightState,
  acceptAgreement,
  resolveConnectLink,
  revokeGrant,
  displayNames,
  ensureNightLink,
  type CaptureInput,
} from "./store";

// The service-role capture is one rpc("hulc_capture", { p }) (Data, 483).
const RESULT = { person_id: "new-person", outcome: "created", owner_user_id: null, capture_id: "capture-1", contact_id: "contact-1", out_of_scope_match: false, reconnect_requested: false };
function admin(resolve: (q: FakeQuery) => FakeResult | undefined = () => undefined) {
  return createFakeSupabase({
    resolve: (q) => {
      const custom = resolve(q);
      if (custom) return custom;
      if (q.table === "rpc:hulc_capture") return { data: [RESULT] };
      return { data: null };
    },
  });
}

const input = (over: Partial<CaptureInput> = {}): CaptureInput => ({
  idempotencyKey: "key-1234567890abcdef",
  source: "connect_card",
  campusId: "c1",
  nightId: "n1",
  firstName: "Lerato",
  lastName: "Mokoena",
  isMinor: false,
  schoolName: null,
  whatsappE164: "+27825550101",
  email: "lerato@example.com",
  guardianName: null,
  guardianWhatsappE164: null,
  guardianRelationship: null,
  responses: ["gave_life", "need_prayer", "gave_life"],
  prayerNeed: "For my family",
  consent: { textId: "t1", wording: "Wording" },
  contactId: "contact-1",
  noContact: false,
  actorUserId: null,
  ...over,
});

const rpcArgs = (fake: ReturnType<typeof admin>) => fake.queries.find((q) => q.table === "rpc:hulc_capture")?.rpc?.args as { p: Record<string, unknown> };

afterEach(() => vi.restoreAllMocks());

describe("capturePerson: one hulc_capture call (must-fix 2)", () => {
  it("an adult: one rpc, nothing else written, the consent snapshot and contact id passed in", async () => {
    const fake = admin();
    expect(await capturePerson(fake.client, input())).toEqual({
      data: { person_id: "new-person", outcome: "created", owner_user_id: null, capture_id: "capture-1", out_of_scope_match: false, reconnect_requested: false },
      error: null,
    });
    expect(fake.queries.map((q) => q.table)).toEqual(["rpc:hulc_capture"]);
    expect(rpcArgs(fake).p).toEqual({
      idempotency_key: "key-1234567890abcdef",
      source: "connect_card",
      campus_id: "c1",
      night_id: "n1",
      first_name: "Lerato",
      last_name: "Mokoena",
      is_minor: false,
      no_contact: false,
      whatsapp_e164: "+27825550101",
      email: "lerato@example.com",
      contact_id: "contact-1",
      responses: ["gave_life", "need_prayer"],
      prayer_need: "For my family",
      consent_given: true,
      consent_text_id: "t1",
      consent_wording: "Wording",
    });
  });

  it("an under-18: guardian only; no phone, email, CRM id, responses or prayer are ever sent", async () => {
    const fake = admin();
    await capturePerson(
      fake.client,
      input({ isMinor: true, schoolName: "Parktown Boys", guardianName: "Mrs Dlamini", guardianWhatsappE164: "+27825550199", guardianRelationship: "parent", consent: null })
    );
    const p = rpcArgs(fake).p;
    expect(p).toMatchObject({ is_minor: true, school_name: "Parktown Boys", guardian_name: "Mrs Dlamini", guardian_whatsapp_e164: "+27825550199", guardian_relationship: "parent" });
    for (const key of ["whatsapp_e164", "email", "contact_id", "responses", "prayer_need", "consent_given"]) expect(p).not.toHaveProperty(key);
  });

  it("an under-18 with the guardian-aware tick: the wording is snapshotted, consent_given not sent (PROVISIONAL)", async () => {
    const fake = admin();
    await capturePerson(fake.client, input({ isMinor: true, consent: null, awarenessWording: "Guardian is aware [PLACEHOLDER]" }));
    const p = rpcArgs(fake).p;
    expect(p).toMatchObject({ consent_wording: "Guardian is aware [PLACEHOLDER]" });
    expect(p).not.toHaveProperty("consent_given");
    expect(p).not.toHaveProperty("consent_text_id");
  });

  it("real consent wins over awareness wording", async () => {
    const fake = admin();
    await capturePerson(fake.client, input({ awarenessWording: "aware" }));
    expect(rpcArgs(fake).p).toMatchObject({ consent_given: true, consent_wording: "Wording" });
  });

  it("sends the campus AND the night as given: no placement, no match_other_campus, no self_consent_reopen", async () => {
    const fake = admin();
    await capturePerson(fake.client, input({ actorUserId: "host-1", source: "host_added" }));
    const p = rpcArgs(fake).p;
    expect(p).toMatchObject({ campus_id: "c1", night_id: "n1", captured_by: "host-1" });
    expect(p).not.toHaveProperty("match_other_campus");
    expect(p).not.toHaveProperty("self_consent_reopen");
  });

  it("a host-added guest: Data's separate attested flag, consent_given NOT sent (PROVISIONAL)", async () => {
    const fake = admin();
    await capturePerson(fake.client, input({ source: "host_added", consent: null, hostAttested: { textId: "t1", wording: "We may WhatsApp you.", attestedBy: "host-1" }, actorUserId: "host-1" }));
    const p = rpcArgs(fake).p;
    expect(p).not.toHaveProperty("consent_given");
    expect(p).toMatchObject({ consent_attested_by_host: true, attested_by: "host-1", consent_text_id: "t1", consent_wording: "We may WhatsApp you.", captured_by: "host-1" });
  });

  it("out-of-scope match (D4): person and owner are null, never a created person; answers were still only SENT to Data, which holds them", async () => {
    const fake = admin(() => ({ data: [{ ...RESULT, outcome: "matched", person_id: null, owner_user_id: null, contact_id: null, out_of_scope_match: true }] }));
    const result = await capturePerson(fake.client, input());
    expect(result).toEqual({
      data: { person_id: null, outcome: "matched", owner_user_id: null, capture_id: "capture-1", out_of_scope_match: true, reconnect_requested: false },
      error: null,
    });
    // Even if a stale RPC leaked ids with the flag set, they are dropped.
    const leaky = admin(() => ({ data: [{ ...RESULT, outcome: "matched", person_id: "other", owner_user_id: "owner", out_of_scope_match: true }] }));
    expect((await capturePerson(leaky.client, input())).data).toMatchObject({ person_id: null, owner_user_id: null, out_of_scope_match: true });
  });

  it("a null person without out_of_scope_match is an error, not a created person", async () => {
    const broken = admin(() => ({ data: [{ ...RESULT, person_id: null }] }));
    expect((await capturePerson(broken.client, input())).error).toBeTruthy();
  });

  it("reconnect_requested is carried through; the app writes nothing to the person", async () => {
    const fake = admin(() => ({ data: [{ ...RESULT, outcome: "matched", reconnect_requested: true }] }));
    const result = await capturePerson(fake.client, input());
    expect(result.data).toMatchObject({ outcome: "matched", reconnect_requested: true });
    expect(fake.queries.map((q) => q.table)).toEqual(["rpc:hulc_capture"]);
  });

  it("already_saved comes straight from Data; errors come back as errors", async () => {
    const saved = admin(() => ({ data: [{ ...RESULT, outcome: "already_saved" }] }));
    expect((await capturePerson(saved.client, input())).data?.outcome).toBe("already_saved");
    const closed = admin(() => ({ error: { code: "HU004", message: "night_closed" } }));
    expect(await capturePerson(closed.client, input())).toMatchObject({ data: null, error: { code: "HU004" } });
    const empty = admin(() => ({ data: [] }));
    expect((await capturePerson(empty.client, input())).error).toBeTruthy();
  });
});

describe("linkPersonContact (CRM link after the capture)", () => {
  it("sets contact_id only on an adult with none", async () => {
    const fake = createFakeSupabase({ resolve: () => ({ data: [{ id: "p1" }] }) });
    expect(await linkPersonContact(fake.client, "p1", "contact-9")).toEqual({ data: true, error: null });
    const upd = fake.queries.find((q) => q.action === "update");
    expect(upd?.table).toBe("hulc_people");
    expect(upd?.payload).toEqual({ contact_id: "contact-9" });
  });
  it("nothing updated is false, not an error", async () => {
    const fake = createFakeSupabase({ resolve: () => ({ data: [] }) });
    expect(await linkPersonContact(fake.client, "p1", "contact-9")).toEqual({ data: false, error: null });
  });
});

describe("listReconnectRequests", () => {
  it("reads open requests with the caller's session, scoped to the campus", async () => {
    const fake = createFakeSupabase({ resolve: () => ({ data: [{ id: "r1", person_id: "p1", created_at: "2026-12-02T10:00:00Z", person: { first_name: "Lerato", last_name: "M", campus_id: "c1" } }] }) });
    const rows = await listReconnectRequests(fake.client, "c1");
    expect(rows.data).toHaveLength(1);
    expect(fake.queries[0]?.table).toBe("hulc_reconnect_requests");
  });

  it("N-c: one row per person while a request is open (the oldest), oldest first; resubmits can't push others past the cap", async () => {
    const mk = (id: string, person: string, at: string) => ({ id, person_id: person, created_at: at, person: { first_name: person, last_name: null, campus_id: "c1" } });
    const rows = [mk("r1", "p1", "2026-12-01T10:00:00Z"), mk("r2", "p1", "2026-12-01T10:05:00Z"), mk("r3", "p2", "2026-12-01T10:06:00Z"), mk("r4", "p1", "2026-12-01T10:07:00Z")];
    const fake = createFakeSupabase({ resolve: () => ({ data: rows }) });
    const out = await listReconnectRequests(fake.client, "c1");
    expect(out.data!.map((r) => r.id)).toEqual(["r1", "r3"]);
    const q = fake.queries[0]!;
    expect(q.filters).toContainEqual({ op: "order", args: ["created_at", { ascending: true }] });
    expect(q.filters).toContainEqual({ op: "limit", args: [1000] });
    // 150 distinct people: capped to 100, oldest first
    const many = Array.from({ length: 150 }, (_, i) => mk(`r${i}`, `p${i}`, `2026-12-01T10:${String(i % 60).padStart(2, "0")}:00Z`));
    const big = createFakeSupabase({ resolve: () => ({ data: many }) });
    expect((await listReconnectRequests(big.client, "c1")).data).toHaveLength(100);
  });
});

describe("night counts and host reads (483)", () => {
  it("add is hulc_add_count with the delta and the key", async () => {
    const fake = createFakeSupabase({ resolve: () => ({ data: 7 }) });
    expect(await addNightCount(fake.client, "n1", "in_room", 1, "k".repeat(20))).toEqual({ data: 7, error: null });
    expect(fake.queries[0]).toMatchObject({ table: "rpc:hulc_add_count", rpc: { args: { p_night_id: "n1", p_kind: "in_room", p_delta: 1, p_idempotency_key: "k".repeat(20) } } });
  });

  it("the guest list is hulc_host_night_people", async () => {
    const fake = createFakeSupabase({ resolve: () => ({ data: [{ person_id: "p1", first_name: "T" }] }) });
    expect((await listHostNightPeople(fake.client, "n1")).data).toHaveLength(1);
    expect(fake.queries[0]!.table).toBe("rpc:hulc_host_night_people");
  });

  it("night state counts captures through hulc_night_capture_counts, not a captures SELECT", async () => {
    const fake = createFakeSupabase({
      resolve: (q) => {
        if (q.table === "hulc_nights") return { data: { id: "n1" } };
        if (q.table === "rpc:hulc_night_capture_counts") return { data: [{ people_added: 3, connect_card: 2, host_added: 1, after_the_night: 0 }] };
        return { data: [] };
      },
    });
    expect((await readNightState(fake.client, "n1")).data?.added).toEqual({ connect_card: 2, host_added: 1, after_the_night: 0 });
    expect(fake.queries.some((q) => q.table === "hulc_captures")).toBe(false);
  });

  it("assign retries once on 40001", async () => {
    let n = 0;
    const fake = createFakeSupabase({
      resolve: (q) => (q.table === "rpc:hulc_assign_owner" ? (++n === 1 ? { error: { code: "40001", message: "serialize" } } : { data: { id: "p1", owner_user_id: "u1" } }) : { data: null }),
    });
    expect((await assignOwner(fake.client, "p1", "u1")).data).toMatchObject({ id: "p1" });
    expect(n).toBe(2);
  });
});

describe("resolveConnectLink", () => {
  const link = (row: unknown) => createFakeSupabase({ resolve: () => ({ data: row }) }).client;
  const base = { campus_id: "c1", night_id: "n1", revoked_at: null, campus: { region_id: "r1", is_active: true }, night: { status: "open" } };

  it("accepts a live link on an active campus and an open night", async () => {
    expect((await resolveConnectLink(link(base), "t")).data).toEqual({ campus_id: "c1", region_id: "r1", night_id: "n1", accepting: true });
  });

  it("refuses revoked links, inactive campuses and closed nights", async () => {
    expect((await resolveConnectLink(link({ ...base, revoked_at: "2026-12-01T00:00:00Z" }), "t")).data?.accepting).toBe(false);
    expect((await resolveConnectLink(link({ ...base, campus: { region_id: "r1", is_active: false } }), "t")).data?.accepting).toBe(false);
    expect((await resolveConnectLink(link({ ...base, night: { status: "closed" } }), "t")).data?.accepting).toBe(false);
    expect((await resolveConnectLink(link({ ...base, night_id: null, night: null }), "t")).data?.accepting).toBe(true);
    expect((await resolveConnectLink(link(null), "t")).data).toBeNull();
  });
});

describe("grants and access log (service role / session)", () => {
  it("revoking an already-revoked or missing grant is P0002", async () => {
    const fake = createFakeSupabase({ resolve: () => ({ data: null }) });
    expect(await revokeGrant(fake.client, "r1", "me")).toMatchObject({ error: { code: "P0002" } });
    const upd = fake.queries.find((q) => q.action === "update");
    expect(upd?.payload).toMatchObject({ revoked_by: "me", revoked_at: expect.any(String) });
  });

  it("a host already on the night (23505) is fine; other errors are not", async () => {
    const dup = createFakeSupabase({ resolve: () => ({ error: { code: "23505", message: "dup" } }) });
    expect(await addNightHost(dup.client, "n1", "u1", "me")).toEqual({ data: true, error: null });
    const bad = createFakeSupabase({ resolve: () => ({ error: { code: "42501", message: "no" } }) });
    expect(await addNightHost(bad.client, "n1", "u1", "me")).toMatchObject({ error: { code: "42501" } });
  });

  it("findLiveGrant matches the live area exactly (nulls as IS NULL)", async () => {
    const fake = createFakeSupabase({ resolve: () => ({ data: [{ id: "r1" }] }) });
    expect(await findLiveGrant(fake.client, { user_id: "u1", role: "host", scope_type: "campus", region_id: null, campus_id: "c1" })).toMatchObject({ data: { id: "r1" } });
  });

  it("nit 6: findUserByEmailPattern is deterministic: oldest account first", async () => {
    const fake = createFakeSupabase({ resolve: () => ({ data: [] }) });
    await findUserByEmailPattern(fake.client, "thandi@example.com");
    const q = fake.queries.find((x) => x.table === "users");
    expect(q?.filters).toContainEqual({ op: "order", args: ["created_at", { ascending: true }] });
  });

  it("logAccess is an rpc with the caller's session and surfaces errors", async () => {
    const fake = createFakeSupabase({ resolve: (q) => (q.table === "rpc:hulc_log_access" ? { error: { code: "42501", message: "no" } } : { data: null }) });
    expect(await logAccess(fake.client, "p1", "view_contact")).toMatchObject({ error: { code: "42501" } });
  });
});

describe("delta 3 store reads and writes", () => {
  it("ensureNightLink is hulc_ensure_night_link with the night and the rotate flag; a row without a token is not_found", async () => {
    const link = { id: "l1", token: "T".repeat(32), campus_id: "c1", night_id: "n1", created_at: "2026-12-02T20:00:00Z" };
    const fake = admin((q) => (q.table === "rpc:hulc_ensure_night_link" ? { data: link } : undefined));
    expect((await ensureNightLink(fake.client, "n1", true)).data).toEqual(link);
    expect(fake.queries[0]).toMatchObject({ rpc: { name: "hulc_ensure_night_link", args: { p_night_id: "n1", p_rotate: true } } });
    expect((await ensureNightLink(admin((q) => (q.table === "rpc:hulc_ensure_night_link" ? { data: null } : undefined)).client, "n1", false)).error?.code).toBe("P0002");
    expect((await ensureNightLink(admin((q) => (q.table === "rpc:hulc_ensure_night_link" ? { error: { code: "42501", message: "x" } } : undefined)).client, "n1", false)).error?.code).toBe("42501");
  });

  it("S2: a 23505 on first-open re-reads the winner's link once (never re-rotates); a second 23505 is surfaced; other errors do not retry", async () => {
    const link = { id: "l1", token: "T".repeat(32), campus_id: "c1", night_id: "n1", created_at: "2026-12-02T20:00:00Z" };
    let calls = 0;
    const raced = admin((q) => {
      if (q.table !== "rpc:hulc_ensure_night_link") return undefined;
      calls += 1;
      return calls === 1 ? { error: { code: "23505", message: "dup" } } : { data: link };
    });
    expect((await ensureNightLink(raced.client, "n1", false)).data).toEqual(link);
    expect(raced.queries.map((q) => q.rpc?.args)).toEqual([
      { p_night_id: "n1", p_rotate: false },
      { p_night_id: "n1", p_rotate: false },
    ]);

    let n = 0;
    const rot = admin((q) => {
      if (q.table !== "rpc:hulc_ensure_night_link") return undefined;
      n += 1;
      return n === 1 ? { error: { code: "23505", message: "dup" } } : { data: link };
    });
    expect((await ensureNightLink(rot.client, "n1", true)).data).toEqual(link);
    expect(rot.queries.map((q) => (q.rpc?.args as { p_rotate?: boolean } | undefined)?.p_rotate)).toEqual([true, false]);

    const twice = admin((q) => (q.table === "rpc:hulc_ensure_night_link" ? { error: { code: "23505", message: "dup" } } : undefined));
    expect((await ensureNightLink(twice.client, "n1", false)).error?.code).toBe("23505");
    expect(twice.queries).toHaveLength(2);

    const forbidden = admin((q) => (q.table === "rpc:hulc_ensure_night_link" ? { error: { code: "42501", message: "x" } } : undefined));
    expect((await ensureNightLink(forbidden.client, "n1", false)).error?.code).toBe("42501");
    expect(forbidden.queries).toHaveLength(1);
  });

  it("displayNames is hulc_display_names with the caller's session: names only, blank and unknown ids simply absent, no users table read", async () => {
    const fake = admin((q) => (q.table === "rpc:hulc_display_names" ? { data: [{ user_id: "u1", display_name: " Thandi M " }, { user_id: "u2", display_name: null }] } : undefined));
    const res = await displayNames(fake.client, ["u1", "u2", "u1", "u3"]);
    expect([...(res.data ?? new Map()).entries()]).toEqual([["u1", "Thandi M"]]);
    expect(fake.queries.map((q) => q.table)).toEqual(["rpc:hulc_display_names"]);
    expect(fake.queries[0]).toMatchObject({ rpc: { args: { p_user_ids: ["u1", "u2", "u3"] } } });
    const none = admin();
    expect((await displayNames(none.client, [])).data?.size).toBe(0);
    expect(none.queries).toHaveLength(0);
  });

  it("readConnectCard: names only, night name falls back to the type, a closed night is not accepting", async () => {
    const row = (night: object | null, revoked: string | null = null) => ({
      data: { revoked_at: revoked, night_id: night ? "n1" : null, campus: { name: "Wits", is_active: true }, night },
    });
    const card = async (r: { data: object }) => (await readConnectCard(admin((q) => (q.table === "hulc_connect_links" ? r : undefined)).client, "tok")).data;
    expect(await card(row({ title: null, starts_at: "2026-12-05T17:00:00Z", status: "open", night_type: { name: "Jesus Night" } }))).toEqual({
      campus_name: "Wits", night_name: "Jesus Night", night_date: "2026-12-05T17:00:00Z", accepting: true,
    });
    expect((await card(row({ title: " Freshers ", starts_at: "2026-12-05T17:00:00Z", status: "open", night_type: [{ name: "Jesus Night" }] })))?.night_name).toBe("Freshers");
    expect(await card(row(null))).toMatchObject({ night_name: null, night_date: null, accepting: true });
    expect((await card(row({ title: null, starts_at: "x", status: "closed", night_type: null })))?.accepting).toBe(false);
    expect((await card(row(null, "2026-12-01T00:00:00Z")))?.accepting).toBe(false);
    // Nit: a link to a night whose row didn't join is closed, like the submit (resolveConnectLink)
    expect((await card({ data: { revoked_at: null, night_id: "n1", campus: { name: "Wits", is_active: true }, night: null } }))?.accepting).toBe(false);
    expect((await card({ data: { revoked_at: null, night_id: "n1", campus: { name: "Wits", is_active: true }, night: { title: null, starts_at: "x", status: "open", night_type: null } } }))?.accepting).toBe(true);
  });

  it("agreement: reads own acceptance of a version; records through hulc_accept_agreement", async () => {
    const seen = admin((q) => (q.table === "hulc_confidentiality_acceptances" ? { data: [{ version: "v1" }] } : undefined));
    expect((await readAcceptance(seen.client, "me", "v1")).data).toBe(true);
    const none = admin((q) => (q.table === "hulc_confidentiality_acceptances" ? { data: [] } : undefined));
    expect((await readAcceptance(none.client, "me", "v1")).data).toBe(false);
    const rec = admin();
    expect((await currentAgreementVersion(admin((q) => (q.table === "rpc:hulc_current_agreement_version" ? { data: "2026-12-draft-1" } : undefined)).client)).data).toBe("2026-12-draft-1");
    expect((await acceptAgreement(rec.client, "v1")).error).toBeNull();
    // Data's hulc_accept_agreement(p_version): the user comes from the session, never from the app
    expect(rec.queries.find((x) => x.table === "rpc:hulc_accept_agreement")).toMatchObject({ rpc: { args: { p_version: "v1" } } });
    expect(rec.queries.some((x) => x.table === "hulc_confidentiality_acceptances" && x.action !== "select")).toBe(false);
  });
});

describe("Data efef1b18 RPCs", () => {
  it("confirmReconnect and attachHeldCapture send the right args, retry once on 40001 and surface errors", async () => {
    const fake = createFakeSupabase({ resolve: () => ({ data: { id: "p1" } }) });
    expect(await confirmReconnect(fake.client, "req-1", "why")).toEqual({ data: true, error: null });
    expect(fake.queries[0]).toMatchObject({ table: "rpc:hulc_confirm_reconnect", rpc: { args: { p_request_id: "req-1", p_reason: "why" } } });
    expect(await attachHeldCapture(fake.client, "cap-1", "why")).toEqual({ data: true, error: null });
    expect(fake.queries[1]).toMatchObject({ table: "rpc:hulc_attach_held_capture", rpc: { args: { p_capture_id: "cap-1", p_reason: "why" } } });
    let first = true;
    const busy = createFakeSupabase({ resolve: () => { if (first) { first = false; return { error: { code: "40001", message: "x" } }; } return { data: null }; } });
    expect(await confirmReconnect(busy.client, "req-1", "why")).toEqual({ data: true, error: null });
    expect(busy.queries).toHaveLength(2);
    const bad = createFakeSupabase({ resolve: () => ({ error: { code: "42501", message: "no" } }) });
    expect(await confirmReconnect(bad.client, "r", "w")).toMatchObject({ error: { code: "42501" } });
    expect(await attachHeldCapture(bad.client, "c", "w")).toMatchObject({ error: { code: "42501" } });
  });

  it("listNightHeldCaptures is hulc_night_held_captures with the night id", async () => {
    const fake = createFakeSupabase({ resolve: () => ({ data: [{ capture_id: "c1" }] }) });
    expect(await listNightHeldCaptures(fake.client, "n1")).toMatchObject({ data: [{ capture_id: "c1" }] });
    expect(fake.queries[0]).toMatchObject({ table: "rpc:hulc_night_held_captures", rpc: { args: { p_night_id: "n1" } } });
  });
});
