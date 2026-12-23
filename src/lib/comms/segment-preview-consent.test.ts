import { describe, expect, it } from "vitest";
import { MAX_TOTAL_NODES, normalizeSegmentRules, previewSegment, type InterestGuardData, type PreviewContact, type SegmentDataSource } from "./segment-preview";

// PR #895 review M1: per-label unsubscribes and the 511 interest guard.
const FAM = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const LIST = "33333333-3333-4333-8333-333333333333";

const c = (id: string, over: Partial<PreviewContact> = {}): PreviewContact => ({
  id, first_name: id, last_name: "Z", email: id + "@example.com", email_normalized: id + "@example.com",
  marketing_status: "subscribed", status: "active", city: null, country: null, ...over,
});

type Opts = {
  contacts: PreviewContact[];
  labels?: Array<{ label_id: string; contact_id: string; added_via?: string }>;
  lists?: Array<[string, string]>;
  globalUnsub?: string[];
  labelUnsub?: Array<{ contact_id: string; label_id: string }>;
  guard?: InterestGuardData | null;
};

function source(o: Opts): SegmentDataSource {
  return {
    contacts: async () => o.contacts,
    labelMembers: async (ids) => (o.labels ?? []).filter((r) => ids.includes(r.label_id)),
    listMembers: async (ids) => (o.lists ?? []).filter(([l]) => ids.includes(l)).map(([list_id, contact_id]) => ({ list_id, contact_id })),
    globalUnsubscribes: async () => o.globalUnsub ?? [],
    labelUnsubscribes: async (ids) => (o.labelUnsub ?? []).filter((u) => ids.includes(u.label_id)),
    suppressedEmails: async () => [],
    interestGuard: async () => (o.guard === undefined ? null : o.guard),
  };
}

function rules(body: unknown) {
  const r = normalizeSegmentRules(body);
  if (!r.ok) throw new Error(r.error);
  return r.rules;
}

const emptyGuard: InterestGuardData = { signups: [], pages: [], consentEvents: [], topicOptins: [], unsubscribeSources: [] };

describe("M1: per-label unsubscribes", () => {
  it("excludes a still-subscribed contact who unsubscribed from the previewed label (FFSA Family case)", async () => {
    const r = await previewSegment(
      source({
        contacts: [c("keep"), c("topicout")],
        labels: [{ label_id: FAM, contact_id: "keep" }, { label_id: FAM, contact_id: "topicout" }],
        labelUnsub: [{ contact_id: "topicout", label_id: FAM }],
      }),
      rules({ labelIds: [FAM] })
    );
    expect(r.count).toBe(1);
    expect(r.excludedByConsent.unsubscribed_label).toBe(1);
    expect(r.sampleContacts.map((s) => s.id)).toEqual(["keep"]);
  });

  it("keeps someone who unsubscribed from one label but is reached through another label they did not leave", async () => {
    const r = await previewSegment(
      source({
        contacts: [c("both")],
        labels: [{ label_id: FAM, contact_id: "both" }, { label_id: OTHER, contact_id: "both" }],
        labelUnsub: [{ contact_id: "both", label_id: FAM }],
      }),
      rules({ labelIds: [FAM, OTHER], match: "any" })
    );
    expect(r.count).toBe(1);
  });

  it("a label unsubscribe for a different label does not exclude", async () => {
    const r = await previewSegment(
      source({ contacts: [c("x")], labels: [{ label_id: FAM, contact_id: "x" }], labelUnsub: [{ contact_id: "x", label_id: OTHER }] }),
      rules({ labelIds: [FAM] })
    );
    expect(r.count).toBe(1);
  });

  it("contacts also reached through a list are not excluded by a label unsubscribe (#860: lists still include them)", async () => {
    const r = await previewSegment(
      source({
        contacts: [c("listed")],
        labels: [{ label_id: FAM, contact_id: "listed" }],
        lists: [[LIST, "listed"]],
        labelUnsub: [{ contact_id: "listed", label_id: FAM }],
      }),
      rules({ labelIds: [FAM], listIds: [LIST], match: "any" })
    );
    expect(r.count).toBe(1);
  });

  it("AND of a label and a list counts as reached through the list", async () => {
    const r = await previewSegment(
      source({ contacts: [c("a")], labels: [{ label_id: FAM, contact_id: "a" }], lists: [[LIST, "a"]], labelUnsub: [{ contact_id: "a", label_id: FAM }] }),
      rules({ labelIds: [FAM], listIds: [LIST] })
    );
    expect(r.count).toBe(1);
  });
});

describe("M1: interest-page guard (511)", () => {
  const labels = [
    { label_id: FAM, contact_id: "unticked", added_via: "interest:family" },
    { label_id: FAM, contact_id: "ticked", added_via: "interest_page" },
    { label_id: FAM, contact_id: "staff", added_via: "staff" },
  ];
  const contacts = [c("unticked"), c("ticked"), c("staff")];
  const guard: InterestGuardData = { ...emptyGuard, pages: [{ id: "p1", label_id: FAM }], signups: [{ contact_id: "ticked", page_id: "p1", keep_updated: true }] };

  it("excludes an unticked interest sign-up, keeps ticked and staff-added members", async () => {
    const r = await previewSegment(source({ contacts, labels, guard }), rules({ labelIds: [FAM] }));
    expect(r.interestGuardApplied).toBe(true);
    expect(r.sampleContacts.map((s) => s.id).sort()).toEqual(["staff", "ticked"]);
    expect(r.excludedByConsent.interest_topic_unconsented).toBe(1);
  });

  it("an in-force opt-in for the topic restores consent", async () => {
    const g = { ...guard, consentEvents: [{ contact_id: "unticked", at: "2026-12-01T00:00:00Z", kind: "opted_in", label_id: FAM }] };
    const r = await previewSegment(source({ contacts, labels, guard: g }), rules({ labelIds: [FAM] }));
    expect(r.count).toBe(3);
  });

  it("a later withdrawal undoes that opt-in", async () => {
    const g = {
      ...guard,
      consentEvents: [
        { contact_id: "unticked", at: "2026-12-01T00:00:00Z", kind: "opted_in", label_id: FAM },
        { contact_id: "unticked", at: "2026-12-05T00:00:00Z", kind: "muted_topic", label_id: FAM },
      ],
    };
    const r = await previewSegment(source({ contacts, labels, guard: g }), rules({ labelIds: [FAM] }));
    expect(r.count).toBe(2);
  });

  it("reports when the interest tables are not available", async () => {
    const r = await previewSegment(source({ contacts, labels }), rules({ labelIds: [FAM] }));
    expect(r.interestGuardApplied).toBe(false);
    expect(r.count).toBe(3);
  });

  it("511 topic-only allow includes a globally unsubscribed contact for that label only", async () => {
    const g = { ...emptyGuard, topicOptins: [{ contact_id: "g", label_id: FAM, granted_at: "2026-12-01T00:00:00Z" }] };
    const contacts2 = [c("g", { marketing_status: "unsubscribed_all" })];
    const lbl = [{ label_id: FAM, contact_id: "g" }];
    const allowed = await previewSegment(source({ contacts: contacts2, labels: lbl, globalUnsub: ["g"], guard: g }), rules({ labelIds: [FAM] }));
    expect(allowed.count).toBe(1);
    const other = await previewSegment(source({ contacts: contacts2, labels: [{ label_id: OTHER, contact_id: "g" }], globalUnsub: ["g"], guard: g }), rules({ labelIds: [OTHER] }));
    expect(other.count).toBe(0);
    expect(other.excludedByConsent.unsubscribed).toBe(1);
  });
});

describe("S6: total rule-tree node cap", () => {
  it("rejects trees over the cap", () => {
    const leaf = { type: "has_label", label_id: FAM };
    const group = { op: "or", rules: Array.from({ length: 50 }, () => ({ op: "and", rules: Array.from({ length: 10 }, () => leaf) })) };
    expect(50 * 11).toBeGreaterThan(MAX_TOTAL_NODES);
    const r = normalizeSegmentRules({ rule: group });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("at most");
    expect(normalizeSegmentRules({ rules: Array.from({ length: 40 }, () => leaf) }).ok).toBe(true);
  });
});

describe("v3 M1: narrowing filters do not switch off label consent rules", () => {
  // FAM members: keep, topicout (unsubscribed from FAM, still subscribed), unticked (interest sign-up, never ticked)
  const contacts = [c("keep", { city: "Durban", country: "South Africa" }), c("topicout", { city: "Durban", country: "South Africa" }), c("unticked", { city: "Durban", country: "South Africa" })];
  const labels = [
    { label_id: FAM, contact_id: "keep", added_via: "staff" },
    { label_id: FAM, contact_id: "topicout", added_via: "staff" },
    { label_id: FAM, contact_id: "unticked", added_via: "interest:family" },
  ];
  const guard: InterestGuardData = { ...emptyGuard, pages: [{ id: "p1", label_id: FAM }] };
  const src = () => source({ contacts, labels, labelUnsub: [{ contact_id: "topicout", label_id: FAM }], guard, lists: [] });

  const narrowed: Array<[string, unknown]> = [
    ["flat label AND status", { labelIds: [FAM], statuses: ["active"] }],
    ["flat label AND campus", { labelIds: [FAM], campuses: ["Durban"] }],
    ["flat label AND country", { labelIds: [FAM], countries: ["South Africa"] }],
    ["flat label AND consent status", { labelIds: [FAM], consentStatuses: ["subscribed"] }],
    ["tree and(label, country)", { rule: { op: "and", rules: [{ type: "has_label", label_id: FAM }, { type: "in_country", countries: ["South Africa"] }] } }],
    ["tree and(label, not(in_list))", { rule: { op: "and", rules: [{ type: "has_label", label_id: FAM }, { op: "not", rule: { type: "in_list", list_id: LIST } }] } }],
    ["tree and(label, status)", { rule: { op: "and", rules: [{ type: "has_label", label_id: FAM }, { type: "status", values: ["active"] }] } }],
    ["tree or(and(label, status))", { rules: [{ op: "and", rules: [{ type: "has_label", label_id: FAM }, { type: "status", values: ["active"] }] }], match: "any" }],
  ];

  for (const [name, body] of narrowed) {
    it(name + ": topic opt-out and unticked interest sign-up stay excluded", async () => {
      const r = await previewSegment(src(), rules(body));
      expect(r.matchedCount).toBe(3);
      expect(r.count).toBe(1);
      expect(r.sampleContacts.map((x) => x.id)).toEqual(["keep"]);
      expect(r.excludedByConsent.unsubscribed_label).toBe(1);
      expect(r.excludedByConsent.interest_topic_unconsented).toBe(1);
    });
  }

  it("topic-only opt-in still counts when the label is narrowed by status / campus / country / NOT", async () => {
    const g: InterestGuardData = { ...emptyGuard, topicOptins: [{ contact_id: "g", label_id: FAM, granted_at: "2026-12-01T00:00:00Z" }] };
    const src2 = source({
      contacts: [c("g", { marketing_status: "unsubscribed_all", city: "Durban", country: "South Africa" })],
      labels: [{ label_id: FAM, contact_id: "g" }],
      globalUnsub: ["g"],
      guard: g,
    });
    for (const body of [
      { labelIds: [FAM] },
      { labelIds: [FAM], statuses: ["active"] },
      { labelIds: [FAM], campuses: ["Durban"] },
      { labelIds: [FAM], countries: ["South Africa"] },
      { rule: { op: "and", rules: [{ type: "has_label", label_id: FAM }, { op: "not", rule: { type: "in_list", list_id: LIST } }] } },
    ]) {
      const r = await previewSegment(src2, rules(body));
      expect(r.count, JSON.stringify(body)).toBe(1);
    }
  });

  it("a bare list, or label OR list, still includes someone who unsubscribed from the label", async () => {
    const s2 = source({
      contacts: [c("topicout")],
      labels: [{ label_id: FAM, contact_id: "topicout" }],
      lists: [[LIST, "topicout"]],
      labelUnsub: [{ contact_id: "topicout", label_id: FAM }],
    });
    expect((await previewSegment(s2, rules({ listIds: [LIST] }))).count).toBe(1);
    expect((await previewSegment(s2, rules({ labelIds: [FAM], listIds: [LIST], match: "any" }))).count).toBe(1);
    expect((await previewSegment(s2, rules({ labelIds: [FAM] }))).count).toBe(0);
  });

  it("a list narrowed by status still counts as reached through the list", async () => {
    const s2 = source({
      contacts: [c("topicout")],
      labels: [{ label_id: FAM, contact_id: "topicout" }],
      lists: [[LIST, "topicout"]],
      labelUnsub: [{ contact_id: "topicout", label_id: FAM }],
    });
    expect((await previewSegment(s2, rules({ listIds: [LIST], statuses: ["active"] }))).count).toBe(1);
  });

  it("status-only or country-only segments have no label rules; global unsubscribe still excludes", async () => {
    const s2 = source({ contacts: [c("a"), c("g", { marketing_status: "unsubscribed_all" })], globalUnsub: ["g"] });
    const r = await previewSegment(s2, rules({ statuses: ["active"] }));
    expect(r.count).toBe(1);
    expect(r.excludedByConsent.unsubscribed).toBe(1);
  });
});
