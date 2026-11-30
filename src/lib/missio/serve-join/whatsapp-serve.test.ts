import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { SERVE_JOIN_CONSENT_VERSION } from "./consent";
import { submitWhatsAppServe } from "./whatsapp-serve";

vi.mock("@/lib/preview-writes", () => ({ previewWritesDisabled: () => false }));
vi.mock("@/lib/missio/serve-form-config-server", () => ({
  loadServeFormConfig: async () => ({ ok: false }),
}));

type Row = Record<string, unknown>;

function mockDb(opts?: { unapplied?: boolean; existingId?: string; contact?: Row | null; uniqueContacts?: string[] }) {
  const submissions: Row[] = opts?.existingId
    ? [{ id: opts.existingId, session_id: "session-1", note: null }]
    : [];
  const people: Row[] = [];
  const unapplied = Boolean(opts?.unapplied);
  const uniqueContacts = opts?.uniqueContacts;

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
        return {
          select: () => ({
            eq: () => ({
              limit: async () => ({
                data: (uniqueContacts ?? []).map((id) => ({ contact_id: id })),
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "org_people") {
        return {
          select: () => ({
            eq: () => ({
              in: async () => ({
                data: (uniqueContacts ?? []).map((id) => ({ contact_id: id })),
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "contacts") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: opts?.contact ?? null, error: null }),
            }),
          }),
        };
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
      consent_version: SERVE_JOIN_CONSENT_VERSION,
      contact_id: null,
    });
    expect(db.people[0]).toMatchObject({
      team_ids: ["tech-team"],
      team_other: "Worship / band",
      phone: "+27820000001",
    });
  });

  it("is idempotent per session and patches a later note", async () => {
    const db = mockDb();
    const first = await submitWhatsAppServe(db, base);
    const second = await submitWhatsAppServe(db, { ...base, note: "Free on Saturday" });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.body.created).toBe(false);
    expect(second.body.id).toBe(first.body.id);
    expect(db.submissions).toHaveLength(1);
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

  it("retries a complete row without WhatsApp-only columns when 429 is missing", async () => {
    const db = mockDb({ unapplied: true });
    const result = await submitWhatsAppServe(db, base);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(db.submissions).toHaveLength(1);
    expect(db.submissions[0].submitter_email).toBe("sam@example.com");
    expect(db.submissions[0]).not.toHaveProperty("session_id");
    expect(db.submissions[0]).not.toHaveProperty("thread_id");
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
    expect(db.submissions[0].consent_version).toBe(SERVE_JOIN_CONSENT_VERSION);
  });
});
