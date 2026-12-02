import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeQuery, type FakeResult } from "@/lib/testing/fake-supabase";
import { capturePerson, resolveConnectLink, type CaptureInput } from "./store";

// The service-role capture writes, in Data's order, against a fake client.
function admin(resolve: (q: FakeQuery) => FakeResult | undefined = () => undefined) {
  return createFakeSupabase({
    resolve: (q) => {
      const custom = resolve(q);
      if (custom) return custom;
      if (q.table === "hulc_people" && q.action === "insert") return { data: { id: "new-person" } };
      if (q.table === "hulc_captures" && q.action === "insert") return { data: { id: "capture-1" } };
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
  responses: ["gave_life", "need_prayer"],
  prayerNeed: "For my family",
  consent: { textId: "t1", wording: "Wording" },
  contactId: "contact-1",
  noContact: false,
  actorUserId: null,
  existingPersonId: null,
  ...over,
});

const writes = (fake: ReturnType<typeof admin>) =>
  fake.queries.filter((q) => q.action !== "select").map((q) => [q.table, q.action, q.payload] as const);

afterEach(() => vi.restoreAllMocks());

describe("capturePerson (service role)", () => {
  it("an adult: person (no phone on it), contacts, capture with the consent snapshot, responses, prayer need", async () => {
    const fake = admin();
    expect(await capturePerson(fake.client, input())).toEqual({ data: { person_id: "new-person", outcome: "created" }, error: null });
    const w = writes(fake);
    expect(w.map(([table]) => table)).toEqual(["hulc_people", "hulc_person_contacts", "hulc_captures", "hulc_person_responses", "hulc_person_private"]);
    expect(w[0]![2]).toMatchObject({ campus_id: "c1", inbox_scope: "campus", is_minor: false, contact_id: "contact-1", first_source: "connect_card" });
    expect(JSON.stringify(w[0]![2])).not.toMatch(/\+27|example\.com|gave_life|family/);
    expect(w[1]![2]).toMatchObject({ person_id: "new-person", whatsapp_e164: "+27825550101", email: "lerato@example.com", guardian_name: null });
    expect(w[2]![2]).toMatchObject({ person_id: "new-person", consent_given: true, consent_text_id: "t1", consent_wording: "Wording", idempotency_key: "key-1234567890abcdef" });
    expect(w[3]![2]).toEqual([
      { capture_id: "capture-1", response: "gave_life" },
      { capture_id: "capture-1", response: "need_prayer" },
    ]);
    expect(w[4]![2]).toMatchObject({ person_id: "new-person", capture_id: "capture-1", kind: "prayer_need", body: "For my family" });
  });

  it("an under-18: no CRM id, guardian only, no responses or prayer, no consent", async () => {
    const fake = admin();
    await capturePerson(
      fake.client,
      input({
        isMinor: true,
        schoolName: "Parktown Boys",
        whatsappE164: "+27825550101",
        email: "kid@example.com",
        guardianName: "Mrs Dlamini",
        guardianWhatsappE164: "+27825550199",
        guardianRelationship: "parent",
        consent: null,
      })
    );
    const w = writes(fake);
    expect(w.map(([table]) => table)).toEqual(["hulc_people", "hulc_person_contacts", "hulc_captures"]);
    expect(w[0]![2]).toMatchObject({ is_minor: true, contact_id: null, school_name: "Parktown Boys" });
    expect(w[1]![2]).toMatchObject({ whatsapp_e164: null, email: null, guardian_name: "Mrs Dlamini", guardian_whatsapp_e164: "+27825550199", guardian_relationship: "parent" });
    expect(w[2]![2]).toMatchObject({ consent_given: false, consent_wording: null });
  });

  it("a known person gets a new capture only", async () => {
    const fake = admin();
    expect(await capturePerson(fake.client, input({ existingPersonId: "known" }))).toMatchObject({ data: { person_id: "known", outcome: "matched" } });
    expect(writes(fake).map(([table]) => table)).toEqual(["hulc_captures", "hulc_person_responses", "hulc_person_private"]);
  });

  it("a WhatsApp race (23505): the new person is removed and the capture goes to the holder", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fake = admin((q) => {
      if (q.table === "hulc_person_contacts" && q.action === "insert") return { error: { code: "23505", message: "dup" } };
      if (q.table === "hulc_person_contacts" && q.action === "select") return { data: [{ person: { id: "holder", owner_user_id: null, contact_id: null, merged_into: null } }] };
      return undefined;
    });
    expect(await capturePerson(fake.client, input())).toMatchObject({ data: { person_id: "holder", outcome: "matched" } });
    const w = writes(fake);
    expect(w.map(([t, a]) => `${t}:${a}`)).toEqual([
      "hulc_people:insert",
      "hulc_person_contacts:insert",
      "hulc_people:delete",
      "hulc_captures:insert",
      "hulc_person_responses:insert",
      "hulc_person_private:insert",
    ]);
    expect(w[3]![2]).toMatchObject({ person_id: "holder" });
  });

  it("a repeated idempotency key (23505 on the capture) is already saved", async () => {
    const fake = admin((q) => (q.table === "hulc_captures" && q.action === "insert" ? { error: { code: "23505" } } : undefined));
    expect(await capturePerson(fake.client, input({ existingPersonId: "known" }))).toMatchObject({ data: { outcome: "already_saved" } });
  });

  it("other errors come back as errors", async () => {
    const fake = admin((q) => (q.table === "hulc_people" && q.action === "insert" ? { error: { code: "23514" } } : undefined));
    expect(await capturePerson(fake.client, input())).toMatchObject({ data: null, error: { code: "23514" } });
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
