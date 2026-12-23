import { describe, expect, it } from "vitest";
import { normalizeSegmentRules, previewSegment, type PreviewContact, type SegmentDataSource } from "./segment-preview";

const L1 = "11111111-1111-4111-8111-111111111111";
const L2 = "22222222-2222-4222-8222-222222222222";
const LIST = "33333333-3333-4333-8333-333333333333";

const c = (id: string, over: Partial<PreviewContact> = {}): PreviewContact => ({
  id, first_name: id.toUpperCase(), last_name: "Zulu", email: id + "@example.com", email_normalized: id + "@example.com",
  marketing_status: "subscribed", status: "active", city: "Pretoria", country: "South Africa", ...over,
});

function source(over: Partial<{ contacts: PreviewContact[]; labels: Array<[string, string]>; lists: Array<[string, string]>; unsub: string[]; suppressed: string[] }> = {}): SegmentDataSource {
  return {
    contacts: async () => over.contacts ?? [],
    labelMembers: async (ids) => (over.labels ?? []).filter(([l]) => ids.includes(l)).map(([label_id, contact_id]) => ({ label_id, contact_id })),
    listMembers: async (ids) => (over.lists ?? []).filter(([l]) => ids.includes(l)).map(([list_id, contact_id]) => ({ list_id, contact_id })),
    globalUnsubscribes: async () => over.unsub ?? [],
    suppressedEmails: async () => over.suppressed ?? [],
    labelUnsubscribes: async () => [],
    interestGuard: async () => null,
  };
}

function norm(body: unknown) {
  const r = normalizeSegmentRules(body);
  if (!r.ok) throw new Error(r.error);
  return r;
}

describe("segment rules normalisation (#860 shape)", () => {
  it("flat builder form with match all/any", () => {
    expect(norm({ labelIds: [L1], listIds: [LIST], statuses: ["active"], consentStatuses: "subscribed", campuses: ["Pretoria"], countries: ["South Africa"] }).rules).toEqual({
      op: "and",
      rules: [
        { type: "has_label", label_id: L1 },
        { type: "in_list", list_id: LIST },
        { type: "status", values: ["active"] },
        { type: "consent_status", values: ["subscribed"] },
        { type: "campus", values: ["Pretoria"] },
        { type: "in_country", countries: ["South Africa"] },
      ],
    });
    expect(norm({ match: "any", labelIds: [L1, L2] }).rules.op).toBe("or");
    expect(norm({ matchMode: "any", labelIds: [L1] }).rules.op).toBe("or");
  });

  it("accepts a 505 rule tree, including not", () => {
    const tree = { op: "and", rules: [{ type: "has_label", label_id: L1 }, { op: "not", rule: { type: "in_list", list_id: LIST } }] };
    expect(norm({ rule: tree }).rules).toEqual(tree);
    expect(norm({ rule: { type: "has_label", label_id: L1 } }).rules).toEqual({ op: "and", rules: [{ type: "has_label", label_id: L1 }] });
    expect(norm({ rules: [{ type: "has_label", label_id: L1 }, { type: "in_list", list_id: LIST }], match: "any" }).rules.op).toBe("or");
  });

  it("flags preview-only leaves that 505 cannot store", () => {
    expect(norm({ labelIds: [L1] }).usesPreviewOnlyLeaves).toBe(false);
    expect(norm({ campuses: ["Wits"] }).usesPreviewOnlyLeaves).toBe(true);
  });

  it("rejects unknown keys, bad uuids, bad enums, empty rules and bad match", () => {
    for (const body of [
      {},
      { labelIds: ["nope"] },
      { match: "some", labelIds: [L1] },
      { labelIds: [L1], colour: "red" },
      { rule: { type: "has_label", label_id: L1, name: "x" } },
      { rule: { type: "mystery" } },
      { statuses: ["deleted"] },
      { rule: { op: "and", rules: [] } },
      null,
    ]) {
      expect(normalizeSegmentRules(body).ok, JSON.stringify(body)).toBe(false);
    }
  });
});

describe("segment preview count and consent exclusion", () => {
  const contacts = [
    c("a"),
    c("b", { marketing_status: "unsubscribed_all" }),
    c("c"),
    c("d", { email: null, email_normalized: null }),
    c("e", { city: "Johannesburg" }),
    c("f", { status: "archived" }),
  ];
  const labels: Array<[string, string]> = [[L1, "a"], [L1, "b"], [L1, "c"], [L1, "d"], [L2, "e"], [L2, "f"]];

  it("counts mailable matches and reports consent exclusions by reason", async () => {
    const r = await previewSegment(source({ contacts, labels, unsub: ["c"], suppressed: ["f@example.com"] }), norm({ labelIds: [L1, L2], match: "any" }).rules);
    expect(r.matchedCount).toBe(6);
    expect(r.count).toBe(2);
    expect(r.excludedByConsentCount).toBe(4);
    expect(r.excludedByConsent).toEqual({ no_email: 1, suppressed: 1, unsubscribed: 1, not_subscribed: 1, unsubscribed_label: 0, interest_topic_unconsented: 0 });
    expect(r.sampleContacts.map((s) => s.id)).toEqual(["a", "e"]);
  });

  it("match all intersects label rules; lists and not work", async () => {
    const lists: Array<[string, string]> = [[LIST, "a"], [LIST, "e"]];
    const all = await previewSegment(source({ contacts, labels, lists }), norm({ labelIds: [L1], listIds: [LIST] }).rules);
    expect(all.sampleContacts.map((s) => s.id)).toEqual(["a"]);
    const not = await previewSegment(source({ contacts, labels, lists }), norm({ rule: { op: "and", rules: [{ type: "in_list", list_id: LIST }, { op: "not", rule: { type: "has_label", label_id: L2 } }] } }).rules);
    expect(not.sampleContacts.map((s) => s.id)).toEqual(["a"]);
  });

  it("campus (city), status and country leaves are case-insensitive where text", async () => {
    const campus = await previewSegment(source({ contacts }), norm({ campuses: [" johannesburg "] }).rules);
    expect(campus.matchedCount).toBe(1);
    const archived = await previewSegment(source({ contacts }), norm({ statuses: ["archived"] }).rules);
    expect(archived.matchedCount).toBe(1);
    const country = await previewSegment(source({ contacts }), norm({ countries: ["south africa"] }).rules);
    expect(country.matchedCount).toBe(6);
  });

  it("sample size is respected", async () => {
    const r = await previewSegment(source({ contacts }), norm({ countries: ["South Africa"] }).rules, 1);
    expect(r.sampleContacts).toHaveLength(1);
    expect(r.count).toBe(4);
  });
});
