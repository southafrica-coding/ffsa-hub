import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeQuery, type FakeResult } from "@/lib/testing/fake-supabase";
import {
  HULC_SELF_CONSENT_REASON,
  addNightHost,
  assignOwner,
  bumpNightCount,
  capturePerson,
  capturePlacement,
  findLiveGrant,
  listHostNightPeople,
  logAccess,
  readNightState,
  reopenOptedOut,
  resolveConnectLink,
  revokeGrant,
  type CaptureInput,
} from "./store";

// The service-role capture is one rpc("hulc_capture", { p }) (Data, 483).
const RESULT = { person_id: "new-person", outcome: "created", owner_user_id: null, capture_id: "capture-1", contact_id: "contact-1" };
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
  existingPersonId: null,
  ...over,
});

const rpcArgs = (fake: ReturnType<typeof admin>) => fake.queries.find((q) => q.table === "rpc:hulc_capture")?.rpc?.args as { p: Record<string, unknown> };

afterEach(() => vi.restoreAllMocks());

describe("capturePerson: one hulc_capture call (must-fix 2)", () => {
  it("an adult: one rpc, nothing else written, the consent snapshot and contact id passed in", async () => {
    const fake = admin();
    expect(await capturePerson(fake.client, input())).toEqual({
      data: { person_id: "new-person", outcome: "created", owner_user_id: null, capture_id: "capture-1", cross_campus: false },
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

  it("a known person on another campus: filed on their campus with NO night (must-fix 1)", async () => {
    const fake = admin(() => ({ data: [{ ...RESULT, outcome: "matched", person_id: "known" }] }));
    const result = await capturePerson(fake.client, input({ existingPersonId: "known", existingCampusId: "c2", actorUserId: "host-1", source: "host_added" }));
    expect(result.data).toMatchObject({ outcome: "matched", cross_campus: true });
    const p = rpcArgs(fake).p;
    expect(p).toMatchObject({ campus_id: "c2", captured_by: "host-1" });
    expect(p).not.toHaveProperty("night_id");
  });

  it("a known person on the same campus keeps the night", async () => {
    const fake = admin();
    await capturePerson(fake.client, input({ existingPersonId: "known", existingCampusId: "c1" }));
    expect(rpcArgs(fake).p).toMatchObject({ campus_id: "c1", night_id: "n1" });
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

describe("capturePlacement", () => {
  it("only a different known campus moves the capture off the night", () => {
    expect(capturePlacement({ campusId: "c1", nightId: "n1" }, null)).toEqual({ campusId: "c1", nightId: "n1", crossCampus: false });
    expect(capturePlacement({ campusId: "c1", nightId: "n1" }, "c1")).toEqual({ campusId: "c1", nightId: "n1", crossCampus: false });
    expect(capturePlacement({ campusId: "c1", nightId: "n1" }, "c2")).toEqual({ campusId: "c2", nightId: null, crossCampus: true });
  });
});

describe("reopenOptedOut (interim self-consent, service role)", () => {
  it("clears side_state only when opted out, then logs opt_out_reversed with the source", async () => {
    const fake = createFakeSupabase({ resolve: (q) => (q.table === "hulc_people" && q.action === "update" ? { data: [{ id: "p1" }] } : { data: null }) });
    expect(await reopenOptedOut(fake.client, "p1")).toEqual({ data: true, error: null });
    const upd = fake.queries.find((q) => q.action === "update");
    expect(upd?.payload).toEqual({ side_state: null, updated_by: null });
    const log = fake.queries.find((q) => q.table === "hulc_timeline");
    expect(log?.payload).toMatchObject({ person_id: "p1", kind: "opt_out_reversed", from_value: "opted_out", to_value: HULC_SELF_CONSENT_REASON });
  });

  it("not opted out (no row updated): nothing logged", async () => {
    const fake = createFakeSupabase({ resolve: () => ({ data: [] }) });
    expect(await reopenOptedOut(fake.client, "p1")).toEqual({ data: false, error: null });
    expect(fake.queries.some((q) => q.table === "hulc_timeline")).toBe(false);
  });
});

describe("night counts and host reads (483)", () => {
  it("bump is hulc_bump_count with the delta", async () => {
    const fake = createFakeSupabase({ resolve: () => ({ data: 7 }) });
    expect(await bumpNightCount(fake.client, "n1", "in_room", 1)).toEqual({ data: 7, error: null });
    expect(fake.queries[0]).toMatchObject({ table: "rpc:hulc_bump_count", rpc: { args: { p_night_id: "n1", p_kind: "in_room", p_delta: 1 } } });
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

  it("logAccess is an rpc with the caller's session and surfaces errors", async () => {
    const fake = createFakeSupabase({ resolve: (q) => (q.table === "rpc:hulc_log_access" ? { error: { code: "42501", message: "no" } } : { data: null }) });
    expect(await logAccess(fake.client, "p1", "view_contact")).toMatchObject({ error: { code: "42501" } });
  });
});
