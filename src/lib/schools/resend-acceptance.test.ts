import { beforeEach, describe, expect, it, vi } from "vitest";

// Mailing and the database are both faked: nothing here can send an email or
// touch a real row.

type Sent = {
  to: string;
  subject: string;
  html: string;
  category: string;
  sourceType?: string | null;
  sourceId?: string | null;
  programDocuments?: { programId: string | null | undefined; emailType: string | string[] };
};
const mail = vi.hoisted(() => ({
  sent: [] as Array<Record<string, unknown>>,
  result: { ok: true, id: "msg_1" } as { ok: true; id: string | null } | { ok: false; error: string; suppressed: boolean },
}));
vi.mock("@/lib/email/send-transactional", () => ({
  sendTransactional: vi.fn(async (input: Record<string, unknown>) => {
    mail.sent.push(input);
    return mail.result;
  }),
}));

const account = vi.hoisted(() => ({ hasPassword: false, calls: [] as string[] }));
vi.mock("@/lib/auth/account-state", () => ({
  userHasPassword: vi.fn(async (_admin: unknown, userId: string) => {
    account.calls.push(userId);
    return account.hasPassword;
  }),
}));

import { accountNoteFor, resendAcceptanceEmail } from "./resend-acceptance";

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let failing: Set<string>;
const RESPONSE = "11111111-1111-4111-8111-111111111111";
const PROGRAM = "22222222-2222-4222-8222-222222222222";
const STUDENT = "33333333-3333-4333-8333-333333333333";
const STAFF = "44444444-4444-4444-8444-444444444444";
const NOW = new Date("2026-12-02T12:00:00.000Z");
const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();

/** In-memory admin client. `auth` throws: this action must never touch it. */
function fakeAdmin() {
  const client = {
    get auth(): never {
      throw new Error("auth admin API must not be used by Resend acceptance email");
    },
    rpc() {
      throw new Error("no rpc: the password check is mocked");
    },
    from(table: string) {
      const filters: Array<(r: Row) => boolean> = [];
      let op: "select" | "insert" = "select";
      let payload: Row = {};
      let limit = Infinity;
      let order: { col: string; asc: boolean } | null = null;
      const run = () => {
        if (failing.has(`${table}:${op}`)) return { data: null, error: { message: `${table} ${op} failed` } };
        const rows = (tables[table] ??= []);
        if (op === "insert") {
          rows.push({ ...payload });
          return { data: null, error: null };
        }
        let match = rows.filter((r) => filters.every((f) => f(r)));
        if (order) {
          const { col, asc } = order;
          match = [...match].sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : 1) * (asc ? 1 : -1));
        }
        return { data: match.slice(0, limit), error: null };
      };
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
        in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q),
        gte: (c: string, v: string) => (filters.push((r) => String(r[c]) >= v), q),
        order: (col: string, o?: { ascending?: boolean }) => ((order = { col, asc: o?.ascending !== false }), q),
        limit: (n: number) => ((limit = n), q),
        insert: (p: Row) => ((op = "insert"), (payload = p), q),
        maybeSingle: async () => {
          const r = run();
          return { data: (r.data as Row[] | null)?.[0] ?? null, error: r.error };
        },
        then: (resolve: (v: unknown) => unknown) => Promise.resolve(run()).then(resolve),
      };
      return q;
    },
  };
  return client;
}

function seed(overrides: { response?: Row; user?: Row; programs?: Row } = {}) {
  tables = {
    application_responses: [
      {
        id: RESPONSE,
        status: "accepted",
        program_id: PROGRAM,
        user_id: STUDENT,
        applicant_email: "applicant@example.test",
        applicant_info: { first_name: "Sam" },
        programs: {
          name: "Fire & Fragrance SA Experience 2027",
          acceptance_email_subject: null,
          acceptance_email_body: null,
          ...overrides.programs,
        },
        ...overrides.response,
      },
    ],
    users: [
      {
        id: STUDENT,
        email: "sam@example.test",
        first_name: "Sam",
        invited_at: null,
        setup_invite_due_on: null,
        ...overrides.user,
      },
    ],
    email_messages: [],
    audit_logs: [],
  };
}

const run = (over: Partial<Parameters<typeof resendAcceptanceEmail>[1]> = {}) =>
  resendAcceptanceEmail(fakeAdmin(), { responseId: RESPONSE, actorId: STAFF, now: NOW, ...over });
const lastMail = () => mail.sent[mail.sent.length - 1] as unknown as Sent;
/** Every link in the email except the stylesheet for the fonts. */
const links = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]).filter((u) => !u.startsWith("https://fonts.googleapis.com/"));

beforeEach(() => {
  mail.sent = [];
  mail.result = { ok: true, id: "msg_1" };
  account.hasPassword = false;
  account.calls = [];
  failing = new Set();
  seed();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("refusals", () => {
  it("not_found for an unknown application, nothing sent", async () => {
    tables.application_responses = [];
    expect(await run()).toEqual({ ok: false, code: "not_found" });
    expect(mail.sent).toHaveLength(0);
  });

  it.each(["submitted", "waitlisted", "rejected", "in_review", "cancelled", "changes_requested"])(
    "not_accepted when the application is %s",
    async (status) => {
      seed({ response: { status } });
      expect(await run()).toEqual({ ok: false, code: "not_accepted" });
      expect(mail.sent).toHaveLength(0);
      expect(tables.audit_logs).toHaveLength(0);
    }
  );

  it("no_email when there is no address anywhere", async () => {
    seed({ response: { applicant_email: null, applicant_info: {} }, user: { email: null } });
    expect(await run()).toEqual({ ok: false, code: "no_email" });
    expect(mail.sent).toHaveLength(0);
  });

  it("email_suppressed when the address is on the suppression list; no audit row", async () => {
    mail.result = { ok: false, error: "Recipient is on the suppression list (bounce)", suppressed: true };
    expect(await run()).toEqual({ ok: false, code: "email_suppressed" });
    expect(tables.audit_logs).toHaveLength(0);
  });

  it("send_failed on a provider error, without leaking the provider text", async () => {
    mail.result = { ok: false, error: "secret provider detail", suppressed: false };
    const res = await run();
    expect(res).toEqual({ ok: false, code: "send_failed" });
    expect(JSON.stringify(res)).not.toContain("secret");
    expect(tables.audit_logs).toHaveLength(0);
  });

  it("server_error when a read fails, nothing sent", async () => {
    failing.add("email_messages:select");
    expect(await run()).toEqual({ ok: false, code: "server_error" });
    expect(mail.sent).toHaveLength(0);
  });
});

describe("cooldown (double-send guard)", () => {
  const ledger = (over: Row) => ({
    source_type: "school_application",
    source_id: RESPONSE,
    category: "application_accepted",
    status: "sent",
    created_at: minutesAgo(3),
    ...over,
  });

  it("refuses with recently_sent and a wait, when one went out 3 minutes ago", async () => {
    tables.email_messages.push(ledger({}));
    const res = await run();
    expect(res).toEqual({ ok: false, code: "recently_sent", retryAfterSeconds: 7 * 60 });
    expect(mail.sent).toHaveLength(0);
    expect(tables.audit_logs).toHaveLength(0);
  });

  it("counts an email that is still queued (a click in flight)", async () => {
    tables.email_messages.push(ledger({ status: "queued", created_at: minutesAgo(0.1) }));
    const res = await run();
    expect(res).toMatchObject({ ok: false, code: "recently_sent" });
  });

  it("counts the enrolment-confirmation category too", async () => {
    tables.email_messages.push(ledger({ category: "enrollment_confirmation" }));
    expect(await run()).toMatchObject({ ok: false, code: "recently_sent" });
  });

  it("allows it once the cooldown has passed", async () => {
    tables.email_messages.push(ledger({ created_at: minutesAgo(10.5) }));
    expect(await run()).toMatchObject({ ok: true });
    expect(mail.sent).toHaveLength(1);
  });

  it("ignores failed, dropped and bounced sends: the applicant never got them", async () => {
    for (const status of ["failed", "dropped", "bounced"]) tables.email_messages.push(ledger({ status }));
    expect(await run()).toMatchObject({ ok: true });
  });

  it("ignores other applications and other kinds of email", async () => {
    tables.email_messages.push(ledger({ source_id: "99999999-9999-4999-8999-999999999999" }));
    tables.email_messages.push(ledger({ category: "reference_request" }));
    tables.email_messages.push(ledger({ source_type: "event_order" }));
    expect(await run()).toMatchObject({ ok: true });
  });

  it("a second resend straight after the first is refused (the first one is in the ledger)", async () => {
    expect(await run()).toMatchObject({ ok: true });
    // sendTransactional (mocked here) records a queued row; model that.
    tables.email_messages.push(ledger({ status: "queued", created_at: NOW.toISOString(), category: lastMail().category }));
    expect(await run()).toMatchObject({ ok: false, code: "recently_sent" });
    expect(mail.sent).toHaveLength(1);
  });
});

describe("what is sent, and what is not", () => {
  it("a new account that has no password gets the acceptance email with NO link or button", async () => {
    const res = await run();
    expect(res).toEqual({ ok: true, email: "sam@example.test", template: "application_accepted", accountNote: "none" });
    expect(mail.sent).toHaveLength(1);
    const m = lastMail();
    expect(m.to).toBe("sam@example.test");
    expect(m.category).toBe("application_accepted");
    expect(m.subject).toBe("You've been accepted to Fire & Fragrance SA Experience 2027");
    expect(links(m.html)).toEqual([]);
    expect(m.html).not.toMatch(/setup|onboarding|token/i);
    expect(m.html).not.toContain("Set Up Your Account");
    expect(m.sourceType).toBe("school_application");
    expect(m.sourceId).toBe(RESPONSE);
  });

  it("never touches the auth admin API, and does not ask for the setup-link documents", async () => {
    // fakeAdmin().auth throws if read; the run would report server_error.
    expect(await run()).toMatchObject({ ok: true });
    expect(lastMail().programDocuments).toEqual({ programId: PROGRAM, emailType: "application_accepted" });
    expect(JSON.stringify(lastMail().programDocuments)).not.toContain("account_setup_link");
  });

  it("link held back for later: the original 'we'll email you on <date>' wording", async () => {
    seed({ user: { invited_at: null, setup_invite_due_on: "2027-01-15" } });
    const res = await run();
    expect(res).toMatchObject({ ok: true, accountNote: "held" });
    expect(lastMail().html).toContain("15 January 2027");
    expect(lastMail().html).toContain("we'll email you a link to set it up");
    expect(links(lastMail().html)).toEqual([]);
  });

  it("link already emailed: says so and points at Forgot password, never promises another link", async () => {
    seed({ user: { invited_at: "2026-11-20T08:00:00.000Z" } });
    const res = await run();
    expect(res).toMatchObject({ ok: true, accountNote: "already_sent" });
    const html = lastMail().html;
    expect(html).toContain("already emailed you a link");
    expect(html).toMatch(/Forgot password/);
    expect(html).not.toContain("we'll email you a link");
    expect(links(html)).toEqual([]);
  });

  it("an applicant who already set a password gets the acceptance email with no account paragraph (they received application_accepted before)", async () => {
    account.hasPassword = true;
    tables.email_messages.push({
      source_type: "school_application",
      source_id: RESPONSE,
      category: "application_accepted",
      status: "delivered",
      created_at: minutesAgo(60 * 24),
    });
    const res = await run();
    expect(res).toMatchObject({ ok: true, template: "application_accepted", accountNote: "none" });
    expect(lastMail().html).not.toMatch(/set it up|Your FFSA Hub account/i);
  });

  it("an applicant with an existing account who was sent the enrolment confirmation gets that again", async () => {
    account.hasPassword = true;
    tables.email_messages.push({
      source_type: "school_application",
      source_id: RESPONSE,
      category: "enrollment_confirmation",
      status: "delivered",
      created_at: minutesAgo(60 * 24),
    });
    const res = await run();
    expect(res).toMatchObject({ ok: true, template: "enrollment_confirmation", accountNote: null });
    expect(lastMail().category).toBe("enrollment_confirmation");
    expect(lastMail().subject).toBe("You're enrolled in Fire & Fragrance SA Experience 2027");
  });

  it("uses the school's custom subject and body, as written", async () => {
    seed({
      programs: {
        acceptance_email_subject: "Welcome {{first_name}} to {{program_name}}",
        acceptance_email_body: "Hi {{first_name}}, see you in January.",
      },
    });
    await run();
    expect(lastMail().subject).toBe("Welcome Sam to Fire & Fragrance SA Experience 2027");
    expect(lastMail().html).toContain("see you in January.");
  });

  it("goes to the account's address, which wins over the application's", async () => {
    await run();
    expect(lastMail().to).toBe("sam@example.test");
    seed({ user: { email: null } });
    await run();
    expect(lastMail().to).toBe("applicant@example.test");
  });
});

describe("audit", () => {
  it("writes exactly one row per sent email, ids only", async () => {
    const res = await run();
    expect(res).toMatchObject({ ok: true });
    expect(tables.audit_logs).toHaveLength(1);
    const row = tables.audit_logs[0];
    expect(row).toMatchObject({
      user_id: STAFF,
      action: "resend_acceptance",
      resource_type: "application_responses",
      resource_id: RESPONSE,
      changes: {
        program_id: PROGRAM,
        recipient_user_id: STUDENT,
        template: "application_accepted",
        account_note: "none",
        message_id: "msg_1",
      },
    });
    const text = JSON.stringify(row);
    expect(text).not.toContain("@");
    expect(text).not.toContain("Sam");
    expect(text).not.toContain("Experience");
  });

  it("an audit failure after the email went out is logged, not reported as a failed send", async () => {
    failing.add("audit_logs:insert");
    const res = await run();
    expect(res).toMatchObject({ ok: true });
    expect(mail.sent).toHaveLength(1);
  });
});

describe("accountNoteFor", () => {
  it("has a password, or no account: says nothing", () => {
    expect(accountNoteFor({ invited_at: "x", setup_invite_due_on: null }, true)).toEqual({ note: "none", setupInviteOn: null });
    expect(accountNoteFor(null, false)).toEqual({ note: "none", setupInviteOn: null });
  });
  it("held, already sent, and unknown", () => {
    expect(accountNoteFor({ invited_at: null, setup_invite_due_on: "2027-02-01" }, false)).toEqual({
      note: "held",
      setupInviteOn: "1 February 2027",
    });
    expect(accountNoteFor({ invited_at: "2026-11-01T00:00:00Z", setup_invite_due_on: "2027-02-01" }, false).note).toBe("already_sent");
    expect(accountNoteFor({ invited_at: null, setup_invite_due_on: null }, false).note).toBe("none");
  });
});
