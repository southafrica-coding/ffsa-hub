import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { approveXeroInvoice, createScheduledInvoice, getXeroInvoicesForEmails } from "@/services/xero";

// Xero is a mocked fetch here: no request leaves the test.
type Call = { method: string; url: string; body: unknown };
let calls: Call[];
let routes: Array<(c: Call) => unknown | undefined>;

function tokens() {
  // getStoredTokens: from("xero_tokens").select().eq().order().limit().single()
  const q = {
    select: () => q,
    eq: () => q,
    order: () => q,
    limit: () => q,
    single: async () => ({
      data: { tenant_id: "tenant", access_token: "tok", refresh_token: "r", expires_at: new Date(Date.now() + 3600_000).toISOString() },
      error: null,
    }),
  };
  return { from: () => q };
}

beforeEach(() => {
  calls = [];
  routes = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const call = { method: init?.method ?? "GET", url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null };
      calls.push(call);
      for (const r of routes) {
        const out = r(call);
        if (out !== undefined) return new Response(JSON.stringify(out), { status: 200 });
      }
      return new Response("not mocked", { status: 500 });
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

const on = (method: string, match: RegExp, out: unknown | ((c: Call) => unknown)) =>
  routes.push((c) => (c.method === method && match.test(c.url) ? (typeof out === "function" ? (out as (c: Call) => unknown)(c) : out) : undefined));

const baseParams = {
  region: "za" as const,
  studentEmail: "student@example.test",
  studentName: "Sam Test",
  dueDate: "2027-01-04",
  reference: "FFSA-11111111-2027-01-04",
  lineItems: [{ itemCode: "FFXYL2027-DEP-B", description: "Deposit", amount: 15000 }],
};

describe("createScheduledInvoice", () => {
  beforeEach(() => {
    on("GET", /Contacts\?where/, { Contacts: [{ ContactID: "contact-1" }] });
    on("POST", /\/Invoices$/, (c: Call) => ({
      Invoices: [{ InvoiceID: "inv-1", InvoiceNumber: "INV-1", Status: (c.body as { Invoices: Array<{ Status: string }> }).Invoices[0].Status }],
    }));
  });

  it("the per-call approve override creates it AUTHORISED and never asks Xero to email it", async () => {
    const res = await createScheduledInvoice(tokens(), { ...baseParams, autoSend: false, approve: true, xeroEmail: false });
    expect(res).toMatchObject({ success: true, status: "AUTHORISED", emailed: false });
    const post = calls.find((c) => c.method === "POST" && /\/Invoices$/.test(c.url))!;
    const inv = (post.body as { Invoices: Array<{ Status: string; Date: string; DueDate: string }> }).Invoices[0];
    expect(inv.Status).toBe("AUTHORISED");
    // Invoice date is today; the due date stays the original (4 Jan 2027 for a deposit).
    expect(inv.Date).toBe(new Date().toISOString().split("T")[0]);
    expect(inv.DueDate).toBe("2027-01-04");
    expect(inv.Date).not.toBe(inv.DueDate);
    expect(calls.some((c) => /\/Email$/.test(c.url))).toBe(false);
  });

  it("the due date stays 4 Jan 2027; the invoice date is today, not the due date", async () => {
    await createScheduledInvoice(tokens(), { ...baseParams, autoSend: false, approve: true, xeroEmail: false });
    const inv = (calls.find((c) => c.method === "POST" && /\/Invoices$/.test(c.url))!.body as { Invoices: Array<{ Date: string; DueDate: string }> }).Invoices[0];
    expect(inv.DueDate).toBe("2027-01-04");
    expect(inv.Date).toBe(new Date().toISOString().split("T")[0]);
    expect(inv.Date).not.toBe("2027-01-04");
  });

  it("default unchanged: autoSend false and no override → DRAFT", async () => {
    const res = await createScheduledInvoice(tokens(), { ...baseParams, autoSend: false, xeroEmail: false });
    expect(res.status).toBe("DRAFT");
  });

  it("default unchanged: autoSend true still approves (and xeroEmail false still means no Xero email)", async () => {
    const res = await createScheduledInvoice(tokens(), { ...baseParams, autoSend: true, xeroEmail: false });
    expect(res.status).toBe("AUTHORISED");
    expect(calls.some((c) => /\/Email$/.test(c.url))).toBe(false);
  });

  it("a code-less line with its own account posts there (tax NONE), without asking Xero for a revenue account", async () => {
    const res = await createScheduledInvoice(tokens(), {
      ...baseParams,
      lineItems: [
        { itemCode: "STORE-CAP-BROWN", description: "Cap", amount: 375 },
        { itemCode: null, accountCode: "1000", taxType: "NONE", description: "Delivery", amount: 99 },
      ],
      autoSend: false,
      approve: true,
      xeroEmail: false,
    });
    expect(res).toMatchObject({ success: true, status: "AUTHORISED" });
    expect(calls.some((c) => /Accounts\?where/.test(c.url))).toBe(false);
    const inv = (calls.find((c) => c.method === "POST" && /\/Invoices$/.test(c.url))!.body as { Invoices: Array<{ LineItems: Array<Record<string, unknown>> }> }).Invoices[0];
    expect(inv.LineItems[0]).toMatchObject({ ItemCode: "STORE-CAP-BROWN" });
    expect(inv.LineItems[0]).not.toHaveProperty("AccountCode");
    expect(inv.LineItems[1]).toMatchObject({ AccountCode: "1000", TaxType: "NONE" });
    expect(inv.LineItems[1]).not.toHaveProperty("ItemCode");
  });

  it("approve refuses, creating nothing, when a line can't be approved", async () => {
    on("GET", /Accounts\?where/, { Accounts: [] });
    const res = await createScheduledInvoice(tokens(), {
      ...baseParams,
      lineItems: [{ itemCode: null, description: "No code", amount: 100 }],
      autoSend: false,
      approve: true,
      xeroEmail: false,
    });
    expect(res.success).toBe(false);
    expect(calls.some((c) => c.method === "POST" && /\/Invoices$/.test(c.url))).toBe(false);
  });
});

describe("approveXeroInvoice", () => {
  it("approves a draft, dated as asked, and doesn't email", async () => {
    on("GET", /Invoices\/inv-1$/, { Invoices: [{ InvoiceID: "inv-1", Status: "DRAFT", InvoiceNumber: "INV-1" }] });
    on("POST", /\/Invoices$/, { Invoices: [{ InvoiceID: "inv-1", Status: "AUTHORISED", InvoiceNumber: "INV-1" }] });
    const res = await approveXeroInvoice(tokens(), "za", "inv-1", { date: "2026-12-02", dueDate: "2027-01-04" });
    expect(res).toEqual({ ok: true, status: "AUTHORISED", invoiceNumber: "INV-1", alreadyApproved: false });
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.body).toEqual({
      Invoices: [{ InvoiceID: "inv-1", Status: "AUTHORISED", Date: "2026-12-02", DueDate: "2027-01-04" }],
    });
    expect((post.body as { Invoices: Array<{ Date: string; DueDate: string }> }).Invoices[0].DueDate).not.toBe(
      (post.body as { Invoices: Array<{ Date: string; DueDate: string }> }).Invoices[0].Date
    );
    expect(calls.some((c) => /\/Email$/.test(c.url))).toBe(false);
  });

  it("approving a draft keeps the original due date (4 Jan 2027) and only changes the invoice date", async () => {
    on("GET", /Invoices\/inv-1$/, {
      Invoices: [{ InvoiceID: "inv-1", Status: "DRAFT", InvoiceNumber: "INV-1", DueDateString: "2027-01-04" }],
    });
    on("POST", /\/Invoices$/, { Invoices: [{ InvoiceID: "inv-1", Status: "AUTHORISED", InvoiceNumber: "INV-1" }] });
    await approveXeroInvoice(tokens(), "za", "inv-1", { date: "2026-12-02", dueDate: "2027-01-04" });
    const inv = (calls.find((c) => c.method === "POST")!.body as { Invoices: Array<{ Date: string; DueDate: string }> }).Invoices[0];
    expect(inv.Date).toBe("2026-12-02");
    expect(inv.DueDate).toBe("2027-01-04");
  });

  it("already approved: no write", async () => {
    on("GET", /Invoices\/inv-1$/, { Invoices: [{ InvoiceID: "inv-1", Status: "AUTHORISED", InvoiceNumber: "INV-1" }] });
    const res = await approveXeroInvoice(tokens(), "za", "inv-1", { date: "2026-12-02", dueDate: "2027-01-04" });
    expect(res).toMatchObject({ ok: true, alreadyApproved: true });
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
  });

  it.each(["PAID", "VOIDED", "DELETED"])("%s: refused, no write", async (status) => {
    on("GET", /Invoices\/inv-1$/, { Invoices: [{ InvoiceID: "inv-1", Status: status }] });
    const res = await approveXeroInvoice(tokens(), "za", "inv-1", { date: "2026-12-02", dueDate: "2027-01-04" });
    expect(res.ok).toBe(false);
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
  });

  it("Xero answering anything but AUTHORISED is a failure", async () => {
    on("GET", /Invoices\/inv-1$/, { Invoices: [{ InvoiceID: "inv-1", Status: "DRAFT" }] });
    on("POST", /\/Invoices$/, { Invoices: [{ InvoiceID: "inv-1", Status: "DRAFT" }] });
    expect((await approveXeroInvoice(tokens(), "za", "inv-1", { date: "2026-12-02", dueDate: "2027-01-04" })).ok).toBe(false);
  });
});

describe("getXeroInvoicesForEmails additions", () => {
  it("counts contacts per email and carries SentToContact", async () => {
    on("GET", /Contacts\?where/, {
      Contacts: [
        { ContactID: "c1", EmailAddress: "a@example.test" },
        { ContactID: "c2", EmailAddress: "A@example.test" },
        { ContactID: "c3", EmailAddress: "b@example.test" },
      ],
    });
    on("GET", /Invoices\?ContactIDs/, {
      Invoices: [{ Type: "ACCREC", InvoiceID: "i1", Status: "AUTHORISED", Contact: { ContactID: "c3" }, SentToContact: true, LineItems: [] }],
    });
    const res = await getXeroInvoicesForEmails(tokens(), "za", ["a@example.test", "b@example.test"]);
    expect(res.contactCounts.get("a@example.test")).toBe(2);
    expect(res.contactCounts.get("b@example.test")).toBe(1);
    expect(res.data.get("b@example.test")?.[0].sentToContact).toBe(true);
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });
});
