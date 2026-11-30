import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { SERVE_JOIN_CONSENT_VERSION, SERVE_JOIN_DATA_CONSENT_TEXT, SERVE_JOIN_PRIVACY_HREF, SERVE_JOIN_PRIVACY_URL, SERVE_JOIN_WHATSAPP_CONSENT_VERSION, SERVE_JOIN_WHATSAPP_DATA_CONSENT_TEXT } from "./consent";
import { loadWhatsAppServeProfile, submitWhatsAppServe } from "./whatsapp-serve";
import { consentMessage, interactiveProblem } from "@/lib/missio/whatsapp/bot/messages";

vi.mock("@/lib/preview-writes", () => ({ previewWritesDisabled: () => false }));
vi.mock("@/lib/missio/serve-form-config-server", () => ({
  loadServeFormConfig: async () => ({ ok: false }),
}));

type Row = Record<string, unknown>;

type MockOpts = {
  unapplied?: boolean;
  existingId?: string;
  contact?: Row | null;
  uniqueContacts?: string[];
  campus?: string | null;
  memberships?: Array<{ house_church_id: string; org_id: string }>;
};

type Filters = Record<string, unknown>;

function query(run: (filters: Filters) => Promise<{ data: unknown; error: unknown }>) {
  const filters: Filters = {};
  const self = {
    select: () => self,
    eq: (key: string, value: unknown) => {
      filters[key] = value;
      return self;
    },
    is: (key: string, value: unknown) => {
      filters[`is:${key}`] = value;
      return self;
    },
    in: (key: string, value: unknown) => {
      filters[`in:${key}`] = value;
      return self;
    },
    limit: () => self,
    maybeSingle: () => run(filters),
    then(onFulfilled: (value: { data: unknown; error: unknown }) => unknown, onRejected?: (reason: unknown) => unknown) {
      return run(filters).then(onFulfilled, onRejected);
    },
  };
  return self;
}

function mockDb(opts?: MockOpts) {
  const submissions: Row[] = opts?.existingId
    ? [{ id: opts.existingId, session_id: "session-1", note: null }]
    : [];
  const people: Row[] = [];
  const unapplied = Boolean(opts?.unapplied);
  const uniqueContacts = opts?.uniqueContacts;
  const memberships = opts?.memberships ?? [];

  const db = {
    submissions,
    people,
    from(table: string) {
      if (table === "missio_serve_submissions") {
        return {
          select: (cols: string) => ({
            eq: (key: string, value: string) => ({
              maybeSingle: async () => {
                if (unapplied && /session_id|thread_id|contact_id/.test(cols + key)) {
                  return { data: null, error: { code: "42703", message: "column session_id does not exist" } };
                }
                const row = submissions.find((item) => item[key] === value) ?? null;
                return { data: row, error: null };
              },
            }),
          }),
          insert: async (row: Row) => {
            if (unapplied && ("session_id" in row || "thread_id" in row || "contact_id" in row)) {
              return { error: { code: "42703", message: "column session_id does not exist" } };
            }
            const clash = submissions.find((item) => item.session_id && item.session_id === row.session_id);
            if (clash) return { error: { code: "23505", message: "duplicate key" } };
            submissions.push(row);
            return { error: null };
          },
          update: (patch: Row) => ({
            eq: (key: string, value: string) => {
              const row = submissions.find((item) => item[key] === value);
              if (row) Object.assign(row, patch);
              return { error: null };
            },
          }),
          delete: () => ({
            eq: (key: string, value: string) => {
              const index = submissions.findIndex((item) => item[key] === value);
              if (index >= 0) submissions.splice(index, 1);
              return { error: null };
            },
          }),
        };
      }
      if (table === "missio_serve_people") {
        return {
          insert: async (rows: Row[]) => {
            people.push(...rows);
            return { error: null };
          },
        };
      }
      if (table === "contact_phones") {
        return query(async () => ({
          data: (uniqueContacts ?? []).map((id) => ({ contact_id: id })),
          error: null,
        }));
      }
      if (table === "org_people") {
        return query(async (filters) => {
          if (filters.contact_id) {
            return { data: opts?.campus ? { campus: opts.campus } : null, error: null };
          }
          return {
            data: (uniqueContacts ?? []).map((id) => ({ contact_id: id })),
            error: null,
          };
        });
      }
      if (table === "contacts") {
        return query(async () => ({ data: opts?.contact ?? null, error: null }));
      }
      if (table === "house_church_members") {
        return query(async () => ({
          data: memberships.map((row) => ({ house_church_id: row.house_church_id })),
          error: null,
        }));
      }
      if (table === "house_churches") {
        return query(async (filters) => {
          const orgId = filters.org_id;
          const ids = new Set((filters["in:id"] as string[] | undefined) ?? []);
          const data = memberships
            .filter((row) => row.org_id === orgId && ids.has(row.house_church_id))
            .map((row) => ({ id: row.house_church_id }));
          return { data, error: null };
        });
      }
      return {};
    },
  };
  return db;
}

const base = {
  orgId: "org-missio",
  threadId: "thread-1",
  sessionId: "session-1",
  e164: "+27820000001",
  firstName: "Sam",
  lastName: "Example",
  email: "sam@example.com",
  teams: [{ id: "tech-team", name: "Tech team" }],
  availability: "monthly" as const,
  experience: "a_little" as const,
  timeIds: ["sunday_service"],
  inHouseChurch: false,
  campus: "potch" as const,
  dataConsent: true,
  whatsappOptIn: true,
  photoConsent: false,
  matchEnabled: false,
  inviteEnabled: false,
};

describe("submitWhatsAppServe", () => {
  it("writes a complete Volunteers row on the same path as the web form", async () => {
    const db = mockDb();
    const result = await submitWhatsAppServe(db, { ...base, teams: [{ id: "fallback-production", name: "Production / tech" }, { id: "fallback-worship", name: "Worship / band" }] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.body.created).toBe(true);
    const row = db.submissions[0];
    expect(row).toMatchObject({
      source: "whatsapp",
      session_id: "session-1",
      thread_id: "thread-1",
      submitter_first: "Sam",
      submitter_last: "Example",
      submitter_email: "sam@example.com",
      time_ids: ["sunday_service"],
      in_house_church: false,
      campus: "potch",
      availability: "monthly",
      experience: "a_little",
      whatsapp_opt_in: true,
      data_consent: true,
      photo_consent: false,
      consent_version: SERVE_JOIN_WHATSAPP_CONSENT_VERSION,
      contact_id: null,
    });
    expect(row.consent_version).not.toBe(SERVE_JOIN_CONSENT_VERSION);
    expect(db.people[0]).toMatchObject({
      team_ids: ["tech-team"],
      team_other: "Worship / band",
      phone: "+27820000001",
    });
  });

  it("writes one Volunteers row per session across first submit, a later note, and a retry", async () => {
    const db = mockDb();
    const first = await submitWhatsAppServe(db, base);
    const note = await submitWhatsAppServe(db, { ...base, note: "Free on Saturday" });
    const retry = await submitWhatsAppServe(db, { ...base, note: "Free on Saturday" });
    expect(first.ok && note.ok && retry.ok).toBe(true);
    if (!first.ok || !note.ok || !retry.ok) return;
    expect(note.body.created).toBe(false);
    expect(retry.body.created).toBe(false);
    expect(note.body.id).toBe(first.body.id);
    expect(retry.body.id).toBe(first.body.id);
    expect(db.submissions).toHaveLength(1);
    expect(db.people).toHaveLength(1);
    expect(db.submissions[0].note).toBe("Free on Saturday");
  });

  it("attaches a contact only when the phone uniquely matches one Missio person", async () => {
    const unique = mockDb({
      uniqueContacts: ["contact-1"],
      contact: { id: "contact-1", first_name: "Samantha", last_name: "Example", email: "sam@example.com", preferred_name: "Sam" },
    });
    const one = await submitWhatsAppServe(unique, { ...base, firstName: "Sam", contactId: null });
    expect(one.ok).toBe(true);
    expect(unique.submissions[0].contact_id).toBe("contact-1");
    expect(unique.submissions[0].submitter_email).toBe("sam@example.com");
    expect(unique.submissions[0].submitter_last).toBe("Example");

    const many = mockDb({ uniqueContacts: ["contact-1", "contact-2"] });
    const ambiguous = await submitWhatsAppServe(many, { ...base, contactId: null });
    expect(ambiguous.ok).toBe(true);
    if (!ambiguous.ok) return;
    expect(many.submissions[0].contact_id).toBeNull();
  });

  it("soft-fails when migration 429 is not applied and email was skipped, without inventing email", async () => {
    const db = mockDb({ unapplied: true });
    const result = await submitWhatsAppServe(db, { ...base, email: null, emailSkipped: true });
    expect(result).toMatchObject({ ok: false, code: "unapplied" });
    expect(db.submissions).toHaveLength(0);
  });

  it("does not insert a fallback row when 429 is missing, even on a complete sign-up, a later note, or a retry", async () => {
    const db = mockDb({ unapplied: true });
    const first = await submitWhatsAppServe(db, base);
    const note = await submitWhatsAppServe(db, { ...base, note: "Free on Saturday" });
    const retry = await submitWhatsAppServe(db, base);
    expect(first).toMatchObject({ ok: false, code: "unapplied" });
    expect(note).toMatchObject({ ok: false, code: "unapplied" });
    expect(retry).toMatchObject({ ok: false, code: "unapplied" });
    expect(db.submissions).toHaveLength(0);
    expect(db.people).toHaveLength(0);
  });

  it("splits a single full name into first and last", async () => {
    const db = mockDb();
    const result = await submitWhatsAppServe(db, { ...base, firstName: "Sam Example", lastName: null });
    expect(result.ok).toBe(true);
    expect(db.submissions[0].submitter_first).toBe("Sam");
    expect(db.submissions[0].submitter_last).toBe("Example");
  });

  it("allows a skipped email only when 429 columns exist, and does not invent one", async () => {
    const db = mockDb();
    const result = await submitWhatsAppServe(db, { ...base, email: null, emailSkipped: true });
    expect(result.ok).toBe(true);
    expect(db.submissions[0].submitter_email).toBeNull();
    expect(db.submissions[0].consent_version).toBe(SERVE_JOIN_WHATSAPP_CONSENT_VERSION);
  });

  it("does not write unless WhatsApp opt-in is explicitly true", async () => {
    for (const whatsappOptIn of [undefined, false] as const) {
      const db = mockDb();
      const result = await submitWhatsAppServe(db, { ...base, whatsappOptIn });
      expect(result).toMatchObject({ ok: false, status: 400, code: "invalid_input" });
      expect(db.submissions).toHaveLength(0);
      expect(db.people).toHaveLength(0);
    }
  });
});

describe("loadWhatsAppServeProfile", () => {
  const contact = { id: "contact-1", first_name: "Sam", last_name: "Example", email: "sam@example.com", preferred_name: "Sam" };

  it("prefills a house church only when it belongs to the same org", async () => {
    const db = mockDb({
      contact,
      uniqueContacts: ["contact-1"],
      campus: "potch",
      memberships: [{ house_church_id: "house-missio", org_id: "org-missio" }],
    });
    const profile = await loadWhatsAppServeProfile(db, { orgId: "org-missio", e164: "+27820000001", contactId: "contact-1" });
    expect(profile).toMatchObject({ inHouseChurch: true, houseId: "house-missio", campus: "potch" });
  });

  it("does not prefill another org's house church", async () => {
    const db = mockDb({
      contact,
      uniqueContacts: ["contact-1"],
      campus: "potch",
      memberships: [{ house_church_id: "house-other", org_id: "org-other" }],
    });
    const profile = await loadWhatsAppServeProfile(db, { orgId: "org-missio", e164: "+27820000001", contactId: "contact-1" });
    expect(profile.houseId).toBeNull();
    expect(profile.inHouseChurch).not.toBe(true);
  });
});

describe("WhatsApp serve consent wording", () => {
  it("stores the WhatsApp consent version and uses in-chat wording with the privacy link, without a children's clause", () => {
    expect(SERVE_JOIN_WHATSAPP_CONSENT_VERSION).not.toBe(SERVE_JOIN_CONSENT_VERSION);
    expect(SERVE_JOIN_WHATSAPP_DATA_CONSENT_TEXT).toBe("I agree Missio may keep these details to arrange serving.");
    expect(SERVE_JOIN_WHATSAPP_DATA_CONSENT_TEXT).not.toMatch(/children/i);
    expect(SERVE_JOIN_DATA_CONSENT_TEXT).toMatch(/children/i);
    expect(SERVE_JOIN_PRIVACY_URL).toBe("https://www.ffsahub.com/serve/missio/privacy");
    expect(SERVE_JOIN_PRIVACY_URL).toContain(SERVE_JOIN_PRIVACY_HREF);

    const message = consentMessage();
    expect(message.body).toContain(SERVE_JOIN_WHATSAPP_DATA_CONSENT_TEXT);
    expect(message.body).toContain(SERVE_JOIN_PRIVACY_URL);
    expect(message.body).toContain(SERVE_JOIN_PRIVACY_HREF);
    expect(message.body).not.toMatch(/children/i);
    expect(interactiveProblem(message)).toBeNull();
  });
});
