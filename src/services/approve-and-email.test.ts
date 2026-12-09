import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeBillingDb, withUpdateHook, type Row } from "@/lib/testing/fake-billing-db";
import type { XeroStudentInvoice } from "@/services/xero";

// Mocked Xero and mail: nothing here can reach Xero, Resend or a database.
const xero = vi.hoisted(() => ({
  getXeroInvoicesForEmails: vi.fn(),
  createScheduledInvoice: vi.fn(),
  approveXeroInvoice: vi.fn(),
  getXeroBrandingThemes: vi.fn(),
  getXeroTrackingOptions: vi.fn(),
}));
vi.mock("@/services/xero", () => ({
  ...xero,
  getXeroRegionForStudent: (n: string | null) => (n === "United States" ? "us" : "za"),
}));
const mail = vi.hoisted(() => ({ sendSchoolInvoiceEmail: vi.fn() }));
vi.mock("@/services/invoice-email-delivery", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/invoice-email-delivery")>()),
  sendSchoolInvoiceEmail: mail.sendSchoolInvoiceEmail,
}));

import {
  listApproveCandidates,
  previewApproveAndEmail,
  sendApproveAndEmail,
  setChargeHold,
} from "@/services/approve-and-email";

const PROGRAM = "prog-ffx";
const ACTOR = "actor-finance";
const NOW = Date.parse("2026-12-02T12:00:00Z");
const TODAY = "2026-12-02";

const user = (n: number, extra: Row = {}) => ({
  id: `user-${n}`,
  email: `student${n}@example.test`,
  first_name: `First${n}`,
  last_name: `Last${n}`,
  nationality: "South Africa",
  ...extra,
});
const plan = (n: number, extra: Row = {}) => ({
  id: `${n}${n}${n}${n}${n}${n}${n}${n}-plan-${n}`,
  program_id: PROGRAM,
  xero_region: "za",
  users: user(n),
  ...extra,
});
const charge = (n: number, extra: Row = {}): Row => {
  const p = extra.student_billing_plans ?? plan(n);
  return {
    id: `charge-${n}`,
    plan_id: p.id,
    status: "needs_decision",
    label: "FFX 2027 deposit",
    amount_zar: 15000,
    due_date: "2027-01-04",
    scheduled_generation_date: "2026-08-01",
    xero_item_code: "FFXYL2027-DEP-B",
    xero_tracking_option: null,
    xero_invoice_id: null,
    xero_invoice_number: null,
    on_hold: false,
    approval_claimed_at: null,
    decision_outcome: null,
    ...extra,
    student_billing_plans: p,
  };
};
const draft = (n: number, extra: Row = {}) =>
  charge(n, { status: "generated", xero_invoice_id: `x-inv-${n}`, xero_invoice_number: `INV-9000${n}`, ...extra });

const TEMPLATES = [
  { id: "tpl-gap", name: "Gap Year 2027", xero_region: "za", subject: "Invoice", body: "Hi", include_online_action: true, is_default: false },
  { id: "tpl-basic", name: "Basic", xero_region: "za", subject: "Invoice", body: "Hi", include_online_action: true, is_default: true },
];
const program = (extra: Row = {}) => ({
  id: PROGRAM,
  name: "Fire & Fragrance SA Experience 2027",
  billing_mode: "hub_scheduled",
  billing_emails_enabled: false,
  email_template_za_id: "tpl-gap",
  email_template_us_id: null,
  xero_branding_theme_za: "Gap Year",
  xero_branding_theme_us: null,
  ...extra,
});

function seed(charges: Row[], extra: Record<string, Row[]> = {}) {
  return createFakeBillingDb({
    student_billing_schedule: charges,
    programs: [program()],
    invoice_email_templates: TEMPLATES,
    email_suppressions: [],
    email_messages: [],
    audit_logs: [],
    ...extra,
  });
}

/** Xero, as the student's contact sees it. */
let xeroBook: Map<string, { invoices: XeroStudentInvoice[]; contacts: number }>;
const xinv = (o: Partial<XeroStudentInvoice> & { invoiceId: string }): XeroStudentInvoice => ({
  invoiceNumber: null,
  status: "DRAFT",
  date: "2026-11-25",
  dueDate: "2027-01-04",
  total: 15000,
  amountPaid: 0,
  amountDue: 15000,
  reference: null,
  lines: [{ itemCode: "FFXYL2027-DEP-B", description: "FFX 2027 deposit", amount: 15000 }],
  sentToContact: false,
  ...o,
});

beforeEach(() => {
  vi.clearAllMocks();
  xeroBook = new Map();
  xero.getXeroInvoicesForEmails.mockImplementation(async (_db: unknown, _region: string, emails: string[]) => {
    const data = new Map<string, XeroStudentInvoice[]>();
    const contactCounts = new Map<string, number>();
    for (const e of emails) {
      const hit = xeroBook.get(e.toLowerCase());
      if (hit) {
        data.set(e.toLowerCase(), hit.invoices);
        contactCounts.set(e.toLowerCase(), hit.contacts);
      }
    }
    return { data, contacts: new Map(), contactCounts, error: null };
  });
  xero.createScheduledInvoice.mockResolvedValue({ success: true, invoiceId: "x-new-1", invoiceNumber: "INV-99001", status: "AUTHORISED" });
  xero.approveXeroInvoice.mockResolvedValue({ ok: true, status: "AUTHORISED", invoiceNumber: null, alreadyApproved: false });
  xero.getXeroBrandingThemes.mockResolvedValue([{ id: "theme-gap", name: "Gap Year" }]);
  xero.getXeroTrackingOptions.mockResolvedValue(null);
  mail.sendSchoolInvoiceEmail.mockResolvedValue({ ok: true, messageId: "msg-1" });
});

const checksOf = (u: { checks: Array<{ key: string; pass: boolean }> }) => Object.fromEntries(u.checks.map((c) => [c.key, c.pass]));

describe("preview", () => {
  it("a clean held charge passes every check and writes nothing", async () => {
    const db = seed([charge(1)]);
    const before = JSON.stringify(db.tables);
    const { units, rejected } = await previewApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-1"], nowMs: NOW });
    expect(rejected).toEqual([]);
    expect(units).toHaveLength(1);
    expect(units[0]).toMatchObject({ kind: "held", action: "create_approved", ok: true, amount: 15000 });
    expect(checksOf(units[0])).toEqual({ state: true, contact_email: true, no_duplicate: true, not_suppressed: true, template: true });
    expect(units[0].checks.find((c) => c.key === "template")?.detail).toBe("SA · Gap Year 2027");
    expect(JSON.stringify(db.tables)).toBe(before);
    expect(db.writes).toEqual([]);
    expect(xero.createScheduledInvoice).not.toHaveBeenCalled();
    expect(xero.approveXeroInvoice).not.toHaveBeenCalled();
    expect(mail.sendSchoolInvoiceEmail).not.toHaveBeenCalled();
  });

  it("an existing Xero contact with the Hub email passes; two contacts with it fail", async () => {
    xeroBook.set("student1@example.test", { invoices: [], contacts: 1 });
    xeroBook.set("student2@example.test", { invoices: [], contacts: 2 });
    const { units } = await previewApproveAndEmail(seed([charge(1), charge(2)]), {
      programId: PROGRAM,
      chargeIds: ["charge-1", "charge-2"],
      nowMs: NOW,
    });
    expect(checksOf(units[0]).contact_email).toBe(true);
    expect(checksOf(units[1]).contact_email).toBe(false);
    expect(units[1].ok).toBe(false);
  });

  it("a duplicate by reference FFSA-<plan8>-2027-01-04 fails", async () => {
    xeroBook.set("student1@example.test", {
      contacts: 1,
      invoices: [xinv({ invoiceId: "x-other", invoiceNumber: "INV-1", reference: "FFSA-11111111-2027-01-04", lines: [] })],
    });
    const { units } = await previewApproveAndEmail(seed([charge(1)]), { programId: PROGRAM, chargeIds: ["charge-1"], nowMs: NOW });
    expect(checksOf(units[0]).no_duplicate).toBe(false);
    expect(units[0].checks.find((c) => c.key === "no_duplicate")?.detail).toContain("INV-1");
  });

  it("a duplicate by item code fails; a voided one with the same code doesn't count", async () => {
    xeroBook.set("student1@example.test", {
      contacts: 1,
      invoices: [xinv({ invoiceId: "x-other", invoiceNumber: "INV-2", status: "AUTHORISED", reference: "by hand" })],
    });
    xeroBook.set("student2@example.test", {
      contacts: 1,
      invoices: [xinv({ invoiceId: "x-void", invoiceNumber: "INV-3", status: "VOIDED", reference: "by hand" })],
    });
    const { units } = await previewApproveAndEmail(seed([charge(1), charge(2)]), {
      programId: PROGRAM,
      chargeIds: ["charge-1", "charge-2"],
      nowMs: NOW,
    });
    expect(checksOf(units[0]).no_duplicate).toBe(false);
    expect(checksOf(units[1]).no_duplicate).toBe(true);
  });

  it("a suppressed address fails", async () => {
    const db = seed([charge(1)], { email_suppressions: [{ email_normalized: "student1@example.test", reason: "bounce" }] });
    const { units } = await previewApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-1"], nowMs: NOW });
    expect(checksOf(units[0]).not_suppressed).toBe(false);
    expect(units[0].ok).toBe(false);
  });

  it("a charge on hold is refused outright, before any Xero read", async () => {
    const { units, rejected } = await previewApproveAndEmail(seed([charge(1, { on_hold: true })]), {
      programId: PROGRAM,
      chargeIds: ["charge-1"],
      nowMs: NOW,
    });
    expect(units).toEqual([]);
    expect(rejected).toEqual([{ chargeId: "charge-1", reason: "On hold. Lift the hold first." }]);
    expect(xero.getXeroInvoicesForEmails).not.toHaveBeenCalled();
  });

  it("refuses scheduled, sent, paid and cancelled charges, and ids from another school", async () => {
    const other = charge(9, { student_billing_plans: plan(9, { program_id: "prog-other" }) });
    const db = seed([
      charge(1, { status: "scheduled" }),
      draft(2, { status: "sent" }),
      draft(3, { status: "paid" }),
      charge(4, { status: "cancelled" }),
      other,
    ]);
    const { units, rejected } = await previewApproveAndEmail(db, {
      programId: PROGRAM,
      chargeIds: ["charge-1", "charge-2", "charge-3", "charge-4", "charge-9"],
      nowMs: NOW,
    });
    expect(units).toEqual([]);
    expect(rejected.map((r) => r.chargeId).sort()).toEqual(["charge-1", "charge-2", "charge-3", "charge-4", "charge-9"]);
  });

  it("a school billed outside the Hub fails the state check", async () => {
    const db = seed([charge(1)], { programs: [program({ billing_mode: "external" })] });
    const { units } = await previewApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-1"], nowMs: NOW });
    expect(checksOf(units[0]).state).toBe(false);
  });

  it("no template for the organisation fails", async () => {
    const db = seed([charge(1)], { invoice_email_templates: [] });
    const { units } = await previewApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-1"], nowMs: NOW });
    expect(checksOf(units[0]).template).toBe(false);
  });

  it("a Xero read error fails the Xero checks", async () => {
    xero.getXeroInvoicesForEmails.mockResolvedValueOnce({ data: new Map(), contacts: new Map(), contactCounts: new Map(), error: "token expired" });
    const { units } = await previewApproveAndEmail(seed([charge(1)]), { programId: PROGRAM, chargeIds: ["charge-1"], nowMs: NOW });
    expect(checksOf(units[0])).toMatchObject({ contact_email: false, no_duplicate: false });
    expect(units[0].ok).toBe(false);
  });

  describe("existing Xero drafts (the 14)", () => {
    it("a draft on the Hub-email contact is approved, not recreated", async () => {
      xeroBook.set("student3@example.test", {
        contacts: 1,
        invoices: [xinv({ invoiceId: "x-inv-3", invoiceNumber: "INV-90003", reference: "FFSA-33333333-2027-01-04" })],
      });
      const { units } = await previewApproveAndEmail(seed([draft(3)]), { programId: PROGRAM, chargeIds: ["charge-3"], nowMs: NOW });
      expect(units[0]).toMatchObject({ kind: "draft", action: "approve_existing", ok: true, invoiceNumber: "INV-90003" });
      // Its own reference and item code are not a duplicate of itself.
      expect(checksOf(units[0])).toEqual({
        state: true,
        contact_email: true,
        no_duplicate: true,
        not_suppressed: true,
        template: true,
        draft_matches: true,
      });
    });

    it("a draft on a contact with a different email fails (an email corrected after invoicing)", async () => {
      xeroBook.set("student3@example.test", { contacts: 0, invoices: [] });
      const { units } = await previewApproveAndEmail(seed([draft(3)]), { programId: PROGRAM, chargeIds: ["charge-3"], nowMs: NOW });
      expect(checksOf(units[0]).contact_email).toBe(false);
      expect(units[0].ok).toBe(false);
    });

    it("approved in Xero but never sent → email only", async () => {
      xeroBook.set("student3@example.test", { contacts: 1, invoices: [xinv({ invoiceId: "x-inv-3", status: "AUTHORISED" })] });
      const { units } = await previewApproveAndEmail(seed([draft(3)]), { programId: PROGRAM, chargeIds: ["charge-3"], nowMs: NOW });
      expect(units[0]).toMatchObject({ action: "email_only", ok: true });
    });

    it("already sent from Xero, paid, or already emailed by the Hub → refused", async () => {
      xeroBook.set("student3@example.test", { contacts: 1, invoices: [xinv({ invoiceId: "x-inv-3", status: "AUTHORISED", sentToContact: true })] });
      xeroBook.set("student4@example.test", { contacts: 1, invoices: [xinv({ invoiceId: "x-inv-4", status: "PAID" })] });
      xeroBook.set("student5@example.test", { contacts: 1, invoices: [xinv({ invoiceId: "x-inv-5" })] });
      const db = seed([draft(3), draft(4), draft(5)], {
        email_messages: [{ id: "m1", source_type: "xero_invoice", source_id: "x-inv-5", category: "school_invoice", status: "sent" }],
      });
      const { units } = await previewApproveAndEmail(db, {
        programId: PROGRAM,
        chargeIds: ["charge-3", "charge-4", "charge-5"],
        nowMs: NOW,
      });
      expect(units.map((u) => u.ok)).toEqual([false, false, false]);
      expect(units.every((u) => checksOf(u).state === false)).toBe(true);
    });

    it("a draft whose amount differs from the charge fails", async () => {
      xeroBook.set("student3@example.test", { contacts: 1, invoices: [xinv({ invoiceId: "x-inv-3", total: 10000 })] });
      const { units } = await previewApproveAndEmail(seed([draft(3)]), { programId: PROGRAM, chargeIds: ["charge-3"], nowMs: NOW });
      expect(checksOf(units[0]).draft_matches).toBe(false);
    });

    it("picking one line of a two-line draft takes the whole invoice", async () => {
      const p = plan(3);
      const a = draft(3, { student_billing_plans: p });
      const b = draft(3, { id: "charge-3b", label: "Monthly", amount_zar: 3950, xero_item_code: "FFX-MONTHLY", student_billing_plans: p });
      xeroBook.set("student3@example.test", {
        contacts: 1,
        invoices: [
          xinv({
            invoiceId: "x-inv-3",
            total: 18950,
            lines: [
              { itemCode: "FFXYL2027-DEP-B", description: "", amount: 15000 },
              { itemCode: "FFX-MONTHLY", description: "", amount: 3950 },
            ],
          }),
        ],
      });
      const { units } = await previewApproveAndEmail(seed([a, b]), { programId: PROGRAM, chargeIds: ["charge-3"], nowMs: NOW });
      expect(units[0].chargeIds.sort()).toEqual(["charge-3", "charge-3b"]);
      expect(units[0].amount).toBe(18950);
      expect(units[0].ok).toBe(true);
    });
  });
});

describe("send", () => {
  it("held: re-dates to today, creates it approved with the per-call override, emails it, marks it sent, one audit row", async () => {
    const db = seed([charge(1)]);
    const res = await sendApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-1"], actorId: ACTOR, nowMs: NOW });
    expect(res).toMatchObject({ sent: 1, stopped: false });
    expect(res.results[0]).toMatchObject({ status: "sent", invoiceNumber: "INV-99001" });

    expect(xero.createScheduledInvoice).toHaveBeenCalledTimes(1);
    const args = xero.createScheduledInvoice.mock.calls[0][1];
    expect(args).toMatchObject({
      region: "za",
      studentEmail: "student1@example.test",
      dueDate: "2027-01-04",
      reference: "FFSA-11111111-2027-01-04",
      approve: true,
      autoSend: false,
      xeroEmail: false,
      brandingThemeId: "theme-gap",
    });
    expect(args.lineItems).toEqual([{ itemCode: "FFXYL2027-DEP-B", description: "FFX 2027 deposit", amount: 15000, tracking: null }]);
    expect(xero.approveXeroInvoice).not.toHaveBeenCalled();

    expect(mail.sendSchoolInvoiceEmail).toHaveBeenCalledTimes(1);
    const m = mail.sendSchoolInvoiceEmail.mock.calls[0][1];
    expect(m).toMatchObject({ region: "za", invoiceId: "x-new-1", to: "student1@example.test", firstName: "First1" });
    expect(m.template.name).toBe("Gap Year 2027");
    expect(m.overrideTo).toBeUndefined();

    const row = db.rows("student_billing_schedule")[0];
    expect(row).toMatchObject({
      status: "sent",
      xero_invoice_id: "x-new-1",
      xero_invoice_number: "INV-99001",
      scheduled_generation_date: TODAY,
      decision_outcome: "issue_separately",
      decided_by: ACTOR,
      due_date: "2027-01-04",
    });
    expect(row.sent_at).toBeTruthy();

    const audit = db.rows("audit_logs");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ user_id: ACTOR, action: "billing.approve_and_email", resource_id: "charge-1" });
    expect(audit[0].changes).toEqual({
      charge_ids: ["charge-1"],
      plan_id: "11111111-plan-1",
      program_id: PROGRAM,
      xero_invoice_id: "x-new-1",
      path: "create_approved",
      email_message_id: "msg-1",
    });
    const text = JSON.stringify(audit);
    expect(text).not.toContain("@");
    expect(text).not.toContain("First1");
    expect(text).not.toContain("15000");
  });

  it("draft: approves the existing invoice dated today, never creates a new one", async () => {
    xeroBook.set("student3@example.test", { contacts: 1, invoices: [xinv({ invoiceId: "x-inv-3", invoiceNumber: "INV-90003" })] });
    const db = seed([draft(3)]);
    const res = await sendApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-3"], actorId: ACTOR, nowMs: NOW });
    expect(res.sent).toBe(1);
    expect(xero.createScheduledInvoice).not.toHaveBeenCalled();
    expect(xero.approveXeroInvoice).toHaveBeenCalledWith(db, "za", "x-inv-3", { date: TODAY, dueDate: "2027-01-04" });
    expect(mail.sendSchoolInvoiceEmail.mock.calls[0][1]).toMatchObject({ invoiceId: "x-inv-3" });
    expect(db.rows("student_billing_schedule")[0]).toMatchObject({
      status: "sent",
      scheduled_generation_date: TODAY,
      xero_invoice_id: "x-inv-3",
      due_date: "2027-01-04",
    });
    expect(db.rows("audit_logs")[0].changes.path).toBe("approve_existing");
  });

  it("both paths keep the original due date (4 Jan 2027) and only the invoice date is today", async () => {
    const created = seed([charge(1)]);
    await sendApproveAndEmail(created, { programId: PROGRAM, chargeIds: ["charge-1"], actorId: ACTOR, nowMs: NOW });
    expect(xero.createScheduledInvoice.mock.calls[0][1]).toMatchObject({ dueDate: "2027-01-04" });
    expect(created.rows("student_billing_schedule")[0].due_date).toBe("2027-01-04");
    expect(created.rows("student_billing_schedule")[0].scheduled_generation_date).toBe(TODAY);

    xeroBook.set("student3@example.test", { contacts: 1, invoices: [xinv({ invoiceId: "x-inv-3", invoiceNumber: "INV-90003" })] });
    const existing = seed([draft(3)]);
    await sendApproveAndEmail(existing, { programId: PROGRAM, chargeIds: ["charge-3"], actorId: ACTOR, nowMs: NOW });
    expect(xero.approveXeroInvoice).toHaveBeenCalledWith(existing, "za", "x-inv-3", { date: TODAY, dueDate: "2027-01-04" });
    expect(existing.rows("student_billing_schedule")[0].due_date).toBe("2027-01-04");
  });

  it("approved-but-unsent draft: emails only, no approve call", async () => {
    xeroBook.set("student3@example.test", { contacts: 1, invoices: [xinv({ invoiceId: "x-inv-3", status: "AUTHORISED" })] });
    const db = seed([draft(3)]);
    await sendApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-3"], actorId: ACTOR, nowMs: NOW });
    expect(xero.approveXeroInvoice).not.toHaveBeenCalled();
    expect(mail.sendSchoolInvoiceEmail).toHaveBeenCalledTimes(1);
  });

  it("one student at a time, stopping at the first failure and reporting where", async () => {
    const db = seed([charge(1), charge(2), charge(3)]);
    xero.createScheduledInvoice
      .mockResolvedValueOnce({ success: true, invoiceId: "x-a", invoiceNumber: "INV-A", status: "AUTHORISED" })
      .mockResolvedValueOnce({ success: true, invoiceId: "x-b", invoiceNumber: "INV-B", status: "AUTHORISED" });
    mail.sendSchoolInvoiceEmail
      .mockResolvedValueOnce({ ok: true, messageId: "m-a" })
      .mockResolvedValueOnce({ ok: false, error: "Resend said no" });
    const res = await sendApproveAndEmail(db, {
      programId: PROGRAM,
      chargeIds: ["charge-3", "charge-1", "charge-2"],
      actorId: ACTOR,
      nowMs: NOW,
    });
    expect(res.sent).toBe(1);
    expect(res.stopped).toBe(true);
    expect(res.results.map((r) => [r.studentName, r.status, r.step ?? null])).toEqual([
      ["First1 Last1", "sent", null],
      ["First2 Last2", "failed", "email"],
      ["First3 Last3", "not_started", null],
    ]);
    expect(res.results[1].error).toContain("INV-B is approved in Xero but the email failed");
    expect(xero.createScheduledInvoice).toHaveBeenCalledTimes(2);
    const rows = Object.fromEntries(db.rows("student_billing_schedule").map((r) => [r.id, r]));
    expect(rows["charge-1"].status).toBe("sent");
    // Approved but not emailed: linked, so nothing is ever created twice.
    expect(rows["charge-2"]).toMatchObject({ status: "generated", xero_invoice_id: "x-b" });
    expect(rows["charge-3"]).toMatchObject({ status: "needs_decision", scheduled_generation_date: "2026-08-01" });
    expect(db.rows("audit_logs")).toHaveLength(1);
  });

  it("a Xero create failure stops before any email and leaves the charge held", async () => {
    xero.createScheduledInvoice.mockResolvedValueOnce({ success: false, error: "Xero 500" });
    const db = seed([charge(1), charge(2)]);
    const res = await sendApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-1", "charge-2"], actorId: ACTOR, nowMs: NOW });
    expect(res.results[0]).toMatchObject({ status: "failed", step: "create", error: "Xero 500" });
    expect(res.results[1].status).toBe("not_started");
    expect(mail.sendSchoolInvoiceEmail).not.toHaveBeenCalled();
    expect(db.rows("student_billing_schedule")[0]).toMatchObject({ status: "needs_decision", xero_invoice_id: null });
  });

  it("re-checks on the server: a duplicate that appeared after the preview stops it, nothing is created", async () => {
    const db = seed([charge(1)]);
    const preview = await previewApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-1"], nowMs: NOW });
    expect(preview.units[0].ok).toBe(true);
    xeroBook.set("student1@example.test", {
      contacts: 1,
      invoices: [xinv({ invoiceId: "x-hand", invoiceNumber: "INV-HAND", status: "AUTHORISED" })],
    });
    const res = await sendApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-1"], actorId: ACTOR, nowMs: NOW });
    expect(res.results[0]).toMatchObject({ status: "failed", step: "checks" });
    expect(res.results[0].error).toContain("INV-HAND");
    expect(xero.createScheduledInvoice).not.toHaveBeenCalled();
    expect(mail.sendSchoolInvoiceEmail).not.toHaveBeenCalled();
    // The claim is released, so finance can fix Xero and try again at once.
    expect(db.rows("student_billing_schedule")[0].approval_claimed_at).toBeNull();
  });

  it("a hold placed just after the claim is caught by the server re-check", async () => {
    const db = seed([charge(1)]);
    // Another tab holds the charge the moment after this request claims it.
    let claimed = false;
    const hooked = withUpdateHook(db, "student_billing_schedule", (p) => {
      if (p.approval_claimed_at) claimed = true;
    });
    const admin = {
      ...hooked,
      from: (t: string) => {
        if (claimed && t === "student_billing_schedule") db.rows("student_billing_schedule")[0].on_hold = true;
        return hooked.from(t);
      },
    };
    const res = await sendApproveAndEmail(admin as never, { programId: PROGRAM, chargeIds: ["charge-1"], actorId: ACTOR, nowMs: NOW });
    expect(res.results[0]).toMatchObject({ status: "failed", step: "checks" });
    expect(xero.createScheduledInvoice).not.toHaveBeenCalled();
    expect(mail.sendSchoolInvoiceEmail).not.toHaveBeenCalled();
  });

  it("a hold placed after the preview stops it", async () => {
    const db = seed([charge(1)]);
    db.rows("student_billing_schedule")[0].on_hold = true;
    const res = await sendApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-1"], actorId: ACTOR, nowMs: NOW });
    expect(res.sent).toBe(0);
    expect(res.stopped).toBe(true);
    expect(res.rejected[0].reason).toContain("On hold");
    expect(xero.createScheduledInvoice).not.toHaveBeenCalled();
  });

  describe("double click, repeat and cooldown", () => {
    it("two sends at once create one invoice and one email", async () => {
      const db = seed([charge(1)]);
      let release!: () => void;
      xero.createScheduledInvoice.mockImplementationOnce(
        () =>
          new Promise((r) => {
            release = () => r({ success: true, invoiceId: "x-1", invoiceNumber: "INV-1", status: "AUTHORISED" });
          })
      );
      const first = sendApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-1"], actorId: ACTOR, nowMs: NOW });
      await vi.waitFor(() => expect(xero.createScheduledInvoice).toHaveBeenCalledTimes(1));
      const second = await sendApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-1"], actorId: ACTOR, nowMs: NOW + 1000 });
      release();
      const done = await first;
      expect(done.sent).toBe(1);
      expect(second.sent).toBe(0);
      expect(second.results[0]).toMatchObject({ status: "failed", step: "claim" });
      expect(xero.createScheduledInvoice).toHaveBeenCalledTimes(1);
      expect(mail.sendSchoolInvoiceEmail).toHaveBeenCalledTimes(1);
    });

    it("a repeat after success does nothing", async () => {
      const db = seed([charge(1)]);
      await sendApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-1"], actorId: ACTOR, nowMs: NOW });
      const again = await sendApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-1"], actorId: ACTOR, nowMs: NOW + 60 * 60_000 });
      expect(again.sent).toBe(0);
      expect(again.rejected[0].reason).toContain("sent");
      expect(xero.createScheduledInvoice).toHaveBeenCalledTimes(1);
      expect(mail.sendSchoolInvoiceEmail).toHaveBeenCalledTimes(1);
    });

    it("after an unclear Xero failure, a retry within 10 minutes is refused; after that the duplicate check decides", async () => {
      const db = seed([charge(1)]);
      xero.createScheduledInvoice.mockResolvedValueOnce({ success: false, error: "timeout" });
      await sendApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-1"], actorId: ACTOR, nowMs: NOW });

      const soon = await sendApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-1"], actorId: ACTOR, nowMs: NOW + 5 * 60_000 });
      expect(soon.results[0]).toMatchObject({ status: "failed", step: "claim" });

      // The timeout had in fact created it in Xero: the duplicate check catches it.
      xeroBook.set("student1@example.test", {
        contacts: 1,
        invoices: [xinv({ invoiceId: "x-ghost", invoiceNumber: "INV-GHOST", reference: "FFSA-11111111-2027-01-04", status: "AUTHORISED" })],
      });
      const later = await sendApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-1"], actorId: ACTOR, nowMs: NOW + 11 * 60_000 });
      expect(later.results[0]).toMatchObject({ status: "failed", step: "checks" });
      expect(xero.createScheduledInvoice).toHaveBeenCalledTimes(1);
      expect(mail.sendSchoolInvoiceEmail).not.toHaveBeenCalled();
    });

    it("the preview reports a fresh claim from someone else", async () => {
      const db = seed([charge(1, { approval_claimed_at: new Date(NOW - 2 * 60_000).toISOString() })]);
      const { units } = await previewApproveAndEmail(db, { programId: PROGRAM, chargeIds: ["charge-1"], nowMs: NOW });
      expect(checksOf(units[0]).state).toBe(false);
    });
  });
});

describe("hold and unhold", () => {
  it("holds unsent charges, skips sent ones and charges mid-approve, audits ids only", async () => {
    const db = seed([
      charge(1),
      draft(2),
      draft(3, { status: "sent" }),
      charge(4, { status: "scheduled" }),
      charge(5, { approval_claimed_at: new Date(NOW - 60_000).toISOString() }),
    ]);
    const res = await setChargeHold(db, {
      programId: PROGRAM,
      chargeIds: ["charge-1", "charge-2", "charge-3", "charge-4", "charge-5"],
      hold: true,
      reason: "Waiting for Carienke: schedule under review",
      actorId: ACTOR,
      nowMs: NOW,
    });
    expect(res.changed.sort()).toEqual(["charge-1", "charge-2", "charge-4"]);
    expect(res.skipped.sort()).toEqual(["charge-3", "charge-5"]);
    const rows = Object.fromEntries(db.rows("student_billing_schedule").map((r) => [r.id, r]));
    expect(rows["charge-2"]).toMatchObject({ on_hold: true, hold_reason: "Waiting for Carienke: schedule under review", held_by: ACTOR });
    const audit = db.rows("audit_logs");
    expect(audit.map((a) => a.action)).toEqual(["billing.charge_hold", "billing.charge_hold", "billing.charge_hold"]);
    expect(JSON.stringify(audit)).not.toContain("Carienke");
    expect(audit[0].changes).toEqual({ charge_id: audit[0].resource_id, plan_id: expect.any(String), program_id: PROGRAM });
  });

  it("unhold lifts it and audits it; a charge from another school is never touched", async () => {
    const other = charge(9, { on_hold: true, student_billing_plans: plan(9, { program_id: "prog-other" }) });
    const db = seed([charge(1, { on_hold: true, hold_reason: "x" }), other]);
    const res = await setChargeHold(db, { programId: PROGRAM, chargeIds: ["charge-1", "charge-9"], hold: false, actorId: ACTOR, nowMs: NOW });
    expect(res.changed).toEqual(["charge-1"]);
    expect(db.rows("student_billing_schedule")[0]).toMatchObject({ on_hold: false, hold_reason: null });
    expect(db.rows("student_billing_schedule")[1].on_hold).toBe(true);
    expect(db.rows("audit_logs").map((a) => a.action)).toEqual(["billing.charge_unhold"]);
  });

  it("the database refuses to invoice a held charge whatever path tries (trigger 476, mirrored in the fake)", async () => {
    const db = seed([draft(1, { on_hold: true })]);
    const { error } = await db.from("student_billing_schedule").update({ status: "sent" }).eq("id", "charge-1");
    expect(error?.message).toContain("on hold");
  });
});

describe("the list", () => {
  it("shows held and draft charges by student, marks held ones not approvable", async () => {
    const db = seed([charge(2), draft(1), charge(3, { on_hold: true, hold_reason: "special case" }), charge(4, { status: "scheduled" })]);
    const rows = await listApproveCandidates(db, PROGRAM);
    expect(rows.map((r) => [r.id, r.approvable, r.onHold])).toEqual([
      ["charge-1", true, false],
      ["charge-2", true, false],
      ["charge-3", false, true],
    ]);
    const all = await listApproveCandidates(db, PROGRAM, { includeScheduled: true });
    expect(all.find((r) => r.id === "charge-4")).toMatchObject({ approvable: false, status: "scheduled" });
  });
});
