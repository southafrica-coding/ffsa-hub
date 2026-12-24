import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const { mockOpenFinance, adminHolder } = vi.hoisted(() => ({ mockOpenFinance: vi.fn(), adminHolder: { admin: null as unknown } }));
vi.mock("@/lib/finance/receipts-access", () => ({
  openFinance: mockOpenFinance,
  isFinanceOpen: (r: Record<string, unknown>) => !("response" in r),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminHolder.admin }));
vi.mock("@/services/xero", () => ({
  getStoredTokens: async () => ({
    tenant_id: "tenant",
    access_token: "token",
    refresh_token: "refresh",
    expires_at: new Date(Date.now() + 3600_000).toISOString(),
    connected_by: null,
  }),
  saveTokens: async () => undefined,
}));

import { POST as batchApprove } from "./batch-approve/route";
import { GET as exportCsv } from "./export.csv/route";
import { GET as getMappings, PATCH as patchMappings } from "./tracking-mappings/route";
import { cashAccountCode, buildXeroDraftPayload } from "@/lib/finance/xero-receipt-drafts";
import { mapReceiptToXero } from "@/lib/departments/receipt-xero-mapper";

type Row = Record<string, unknown>;
type Write = { table: string; op: "update" | "insert"; payload: Row; filters: Array<[string, unknown]> };

function fakeAdmin(tables: Record<string, Row[]>, writes: Write[] = []) {
  return {
    from(table: string) {
      const rows = (tables[table] ??= []);
      const filters: Array<[string, (r: Row) => boolean]> = [];
      let op: "select" | "update" | "insert" = "select";
      let payload: Row = {};
      const rawFilters: Array<[string, unknown]> = [];
      const chain: Record<string, unknown> = {};
      const self = () => chain;
      for (const m of ["select", "neq", "gte", "lte", "is", "or", "order", "limit", "ilike", "not"]) chain[m] = self;
      chain.eq = (c: string, v: unknown) => { filters.push([c, (r) => r[c] === v]); rawFilters.push([c, v]); return chain; };
      chain.in = (c: string, vs: unknown[]) => { filters.push([c, (r) => vs.includes(r[c])]); return chain; };
      chain.update = (p: Row) => { op = "update"; payload = p; return chain; };
      chain.insert = (p: Row) => { op = "insert"; payload = p; return chain; };
      const run = () => {
        const matched = rows.filter((r) => filters.every(([, f]) => f(r)));
        if (op === "update") {
          writes.push({ table, op, payload, filters: rawFilters });
          for (const r of matched) Object.assign(r, payload);
          return matched.map((r) => ({ ...r }));
        }
        if (op === "insert") {
          writes.push({ table, op, payload, filters: rawFilters });
          return [];
        }
        return matched.map((r) => ({ ...r }));
      };
      chain.maybeSingle = async () => ({ data: run()[0] ?? null, error: null });
      chain.single = async () => ({ data: run()[0] ?? null, error: null });
      chain.then = (resolve: (v: unknown) => void) => resolve({ data: run(), error: null });
      return chain;
    },
  };
}

const R1 = "11111111-1111-4111-8111-111111111111";
const D1 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const CARD = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const receipt = (extra: Row = {}): Row => ({
  id: R1, department_id: D1, submitted_by: "member", amount_cents: 12550, currency: "ZAR", merchant: "Engen", receipt_date: "2026-12-20",
  storage_path: D1 + "/member/x.jpg", category: "general", status: "submitted", payment_method: "base_card", payment_card_id: CARD,
  reimbursement_status: "not_applicable", is_duplicate_dismissed: false, source_channel: "hub", ocr_status: "done",
  xero_account_code: "3010-020", xero_tracking_category: "Schools", xero_tracking_option: "FFBX 26", xero_tax_type: "NONE",
  budget_line_id: "line-1", xero_ref: null, reimbursement_reference: null, ...extra,
});
const req = (body: unknown, method = "POST") => new Request("http://localhost/x", { method, body: JSON.stringify(body) });
const financeStaff = () => ({ supabase: {}, userId: "coreen", isFinanceStaff: true, isFinanceReader: true });

let xeroCalls: Array<{ url: string; body: unknown }> = [];
beforeEach(() => {
  vi.clearAllMocks();
  xeroCalls = [];
  vi.stubEnv("DEPARTMENT_RECEIPTS_XERO_DRAFT_ENABLED", "true");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body: string }) => {
    xeroCalls.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ BankTransactions: [{ BankTransactionID: "bt-1" }], Invoices: [{ InvoiceID: "inv-1" }] }), { status: 200 });
  }));
  mockOpenFinance.mockResolvedValue(financeStaff());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Xero sync by payment method (live audit alignment)", () => {
  const tables = (r: Row) => ({
    department_receipts: [r],
    base_payment_cards: [{ id: CARD, label: "FFBX card", last4: "1234", xero_bank_account_code: "5060", xero_bank_account_id: null }],
    users: [{ id: "member", first_name: "Ana", last_name: "D" }],
  });

  it("base_card with syncToXero never creates Spend Money and stays approved with skipped_bank_feed", async () => {
    const writes: Write[] = [];
    adminHolder.admin = fakeAdmin(tables(receipt()), writes);
    const body = await (await batchApprove(req({ receiptIds: [R1], syncToXero: true }))).json();
    expect(body.approvedCount).toBe(1);
    expect(body.results[0].status).toBe("approved");
    expect(body.results[0].xero).toMatchObject({
      synced: false,
      xeroSynced: false,
      xeroSyncStatus: "skipped_bank_feed",
      xeroSkippedReason: "Card spend is reconciled from FNB bank feeds in Xero; kept coded in Hub to avoid duplicate transactions.",
    });
    expect(xeroCalls).toHaveLength(0);
    expect(writes.some((w) => w.payload.status === "synced_xero")).toBe(false);
  });

  it("cash with syncToXero posts Draft Spend Money to 5160 CASHBOOK", async () => {
    adminHolder.admin = fakeAdmin(tables(receipt({ payment_method: "cash", payment_card_id: null })));
    const body = await (await batchApprove(req({ receiptIds: [R1], syncToXero: true }))).json();
    expect(body.results[0].xero).toMatchObject({ synced: true, kind: "spend_money", xeroRef: "bt-1" });
    expect(body.results[0].status).toBe("synced_xero");
    expect(xeroCalls).toHaveLength(1);
    expect(xeroCalls[0].url).toContain("BankTransactions");
    const bt = (xeroCalls[0].body as { BankTransactions: Row[] }).BankTransactions[0];
    expect(bt).toMatchObject({ Type: "SPEND", Status: "DRAFT", BankAccount: { Code: "5160" } });
  });

  it("cash uses DEPARTMENT_RECEIPTS_XERO_CASH_ACCOUNT_CODE when set", async () => {
    vi.stubEnv("DEPARTMENT_RECEIPTS_XERO_CASH_ACCOUNT_CODE", "5170");
    expect(cashAccountCode()).toBe("5170");
    adminHolder.admin = fakeAdmin(tables(receipt({ payment_method: "cash", payment_card_id: null })));
    await batchApprove(req({ receiptIds: [R1], syncToXero: true }));
    const bt = (xeroCalls[0].body as { BankTransactions: Row[] }).BankTransactions[0];
    expect(bt.BankAccount).toEqual({ Code: "5170" });
  });

  it("personal_reimbursement with syncToXero posts a Draft ACCPAY bill", async () => {
    adminHolder.admin = fakeAdmin(tables(receipt({ payment_method: "personal_reimbursement", payment_card_id: null })));
    const body = await (await batchApprove(req({ receiptIds: [R1], syncToXero: true }))).json();
    expect(body.results[0].xero).toMatchObject({ synced: true, kind: "bill", xeroRef: "inv-1" });
    expect(xeroCalls[0].url).toContain("Invoices");
    const inv = (xeroCalls[0].body as { Invoices: Row[] }).Invoices[0];
    expect(inv).toMatchObject({ Type: "ACCPAY", Status: "DRAFT" });
  });

  it("Spend Money payload is always DRAFT", () => {
    const p = buildXeroDraftPayload({ kind: "spend_money", contactName: "x", date: "2026-12-20", reference: "r", bankAccountCode: "5160", lines: [{ description: "d", amountCents: 100, accountCode: "3000" }] });
    expect((p.body as { BankTransactions: Row[] }).BankTransactions[0].Status).toBe("DRAFT");
  });
});

const tracking = (): Row[] => [
  { id: "t1", tracking_category_id: "min", category_name: "Ministries", option_id: "m1", option_name: "Worship & Prayer", department_id: null },
  { id: "t2", tracking_category_id: "min", category_name: "Ministries", option_id: "m2", option_name: "Missio - Potch", department_id: null },
  { id: "t3", tracking_category_id: "sch", category_name: "Schools", option_id: "s1", option_name: "FFBX 26", department_id: null },
  { id: "t4", tracking_category_id: "sch", category_name: "Schools", option_id: "s2", option_name: "SBS 2026", department_id: D1 },
];
const mappingTables = () => ({
  xero_tracking_cache: tracking(),
  staff_ministries: [{ id: D1, slug: "prayer-worship", name: "Prayer & Worship", is_active: true }],
  base_payment_cards: [{ id: CARD, label: "FFBX card", last4: "1234", bank_name: "FNB", xero_bank_account_code: "5060", xero_bank_account_id: null, department_id: null, is_active: true }],
  xero_account_cache: [{ code: "5060", name: "FFBX - 62882155362", type: "BANK", status: "active" }],
});

describe("GET/PATCH /api/finance/receipts/tracking-mappings", () => {
  it("GET returns 401/403 from the finance read gate", async () => {
    mockOpenFinance.mockResolvedValue({ response: NextResponse.json({}, { status: 401 }) });
    expect((await getMappings()).status).toBe(401);
    mockOpenFinance.mockResolvedValue({ response: NextResponse.json({}, { status: 403 }) });
    expect((await getMappings()).status).toBe(403);
    expect(mockOpenFinance).toHaveBeenCalledWith("read");
  });

  it("GET lists Ministries and Schools options, departments, cards and audit suggestions", async () => {
    adminHolder.admin = fakeAdmin(mappingTables());
    const res = await getMappings();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.trackingCategories).toEqual(["Ministries", "Schools"]);
    expect(body.trackingOptions).toHaveLength(4);
    expect(body.trackingOptions.find((o: Row) => o.optionName === "SBS 2026")).toMatchObject({ trackingCategoryName: "Schools", departmentId: D1 });
    expect(body.departments[0]).toMatchObject({ id: D1, name: "Prayer & Worship" });
    expect(body.departments[0].mappedTracking[0]).toMatchObject({ optionName: "SBS 2026", trackingCategoryName: "Schools" });
    expect(body.cards[0]).toMatchObject({ id: CARD, xeroBankAccountCode: "5060", suggestedTracking: { trackingCategoryName: "Schools", optionName: "FFBX 26" } });
    const codes = body.suggestedMappings.map((s: Row) => s.bankAccountCode + ":" + s.trackingCategoryName + "/" + s.trackingOptionName);
    expect(codes).toEqual(expect.arrayContaining(["5060:Schools/FFBX 26", "5120:Schools/SBS 2026", "5080:Schools/Ltrack 2026.4", "5110:Ministries/Missio - Potch", "5100:Ministries/HULC"]));
    expect(body.suggestedMappings.find((s: Row) => s.bankAccountCode === "5120").trackingOptionFound).toBe(true);
  });

  it("PATCH requires finance staff (write gate)", async () => {
    mockOpenFinance.mockResolvedValue({ response: NextResponse.json({}, { status: 403 }) });
    expect((await patchMappings(req({ departmentMappings: [] }, "PATCH"))).status).toBe(403);
    expect(mockOpenFinance).toHaveBeenCalledWith("write");
  });

  it("PATCH maps a department to both a Ministries and a Schools option", async () => {
    const writes: Write[] = [];
    const t = mappingTables();
    adminHolder.admin = fakeAdmin(t, writes);
    const res = await patchMappings(req({ departmentMappings: [{ departmentId: D1, options: [{ trackingCategoryName: "Ministries", optionName: "Worship & Prayer" }, { trackingOptionId: "t3" }] }] }, "PATCH"));
    expect(res.status).toBe(200);
    const body = await res.json();
    const mapped = body.departments[0].mappedTracking.map((o: Row) => o.trackingCategoryName + "/" + o.optionName).sort();
    expect(mapped).toEqual(["Ministries/Worship & Prayer", "Schools/FFBX 26"]);
    expect(t.xero_tracking_cache.find((x) => x.id === "t4")!.department_id).toBeNull();
  });

  it("PATCH rejects two options from the same category and unknown options", async () => {
    adminHolder.admin = fakeAdmin(mappingTables());
    expect((await patchMappings(req({ departmentMappings: [{ departmentId: D1, options: [{ trackingOptionId: "t3" }, { trackingOptionId: "t4" }] }] }, "PATCH"))).status).toBe(400);
    expect((await patchMappings(req({ departmentMappings: [{ departmentId: D1, options: [{ trackingOptionId: "nope" }] }] }, "PATCH"))).status).toBe(400);
  });

  it("PATCH updates card department and bank account code using existing 545 columns", async () => {
    const t = mappingTables();
    adminHolder.admin = fakeAdmin(t);
    const res = await patchMappings(req({ cardMappings: [{ cardId: CARD, departmentId: D1, xeroBankAccountCode: "5120" }] }, "PATCH"));
    expect(res.status).toBe(200);
    expect(t.base_payment_cards[0]).toMatchObject({ department_id: D1, xero_bank_account_code: "5120" });
    expect((await res.json()).cards[0].suggestedTracking).toMatchObject({ optionName: "SBS 2026" });
  });
});

describe("auto-mapper tracking across Ministries and Schools", () => {
  const data = () => ({
    rules: [],
    accounts: [],
    tracking: tracking().map((t) => ({ ...t })) as never,
    cards: [{ id: CARD, xero_bank_account_code: "5060", department_id: null }],
  });

  it("uses the card / bank-account suggestion (5060 -> Schools / FFBX 26) before the department mapping", () => {
    const m = mapReceiptToXero({ departmentId: D1, paymentCardId: CARD }, data());
    expect(m).toMatchObject({ xeroTrackingCategory: "Schools", xeroTrackingOption: "FFBX 26", trackingSource: "card" });
  });

  it("uses the department mapping in xero_tracking_cache, including Schools", () => {
    const m = mapReceiptToXero({ departmentId: D1 }, data());
    expect(m).toMatchObject({ xeroTrackingCategory: "Schools", xeroTrackingOption: "SBS 2026", trackingSource: "department" });
  });

  it("matches a Hub department name to a differently named option via the audit suggestions", () => {
    const m = mapReceiptToXero({ departmentId: "other", departmentName: "Prayer & Worship" }, data());
    expect(m).toMatchObject({ xeroTrackingCategory: "Ministries", xeroTrackingOption: "Worship & Prayer", trackingSource: "name" });
  });

  it("budget line tracking wins over the card suggestion and resolves the Schools category", () => {
    const m = mapReceiptToXero(
      { departmentId: D1, paymentCardId: CARD, budgetLine: { id: "l", department_id: D1, xero_account_code: "3030", xero_tracking_option: "SBS 2026" } },
      data()
    );
    expect(m).toMatchObject({ xeroTrackingCategory: "Schools", xeroTrackingOption: "SBS 2026", trackingSource: "budget_line" });
  });
});

describe("CSV export: 17 Finance coding columns", () => {
  it("writes the exact header and clean values", async () => {
    adminHolder.admin = fakeAdmin({
      department_receipts: [
        receipt({ status: "approved" }),
        receipt({ id: "22222222-2222-4222-8222-222222222222", payment_method: "cash", payment_card_id: null, merchant: " =Cash shop", amount_cents: 5000, budget_line_id: null }),
        receipt({ id: "33333333-3333-4333-8333-333333333333", payment_method: "personal_reimbursement", payment_card_id: null, reimbursement_reference: "REIM-7" }),
      ],
      staff_ministries: [{ id: D1, name: "Prayer & Worship" }],
      base_payment_cards: [{ id: CARD, label: "FFBX card", last4: "1234", xero_bank_account_code: "5060" }],
      department_budget_lines: [{ id: "line-1", name: "Hospitality" }],
      xero_account_cache: [{ code: "3010-020", name: "Student Support - Entertainment / Hospitality" }, { code: "5160", name: "CASHBOOK" }],
      users: [{ id: "member", first_name: "Ana", last_name: "D" }],
    });
    const res = await exportCsv(new Request("http://localhost/api/finance/receipts/export.csv"));
    expect(res.status).toBe(200);
    const lines = (await res.text()).trim().split("\r\n");
    const header = lines[0].split(",");
    expect(header).toHaveLength(17);
    expect(lines[0]).toBe("Date,Vendor,Amount,Currency,Payment Method,Card / Bank Account,Department,Xero Account Code,Xero Account Name,Tracking Category,Tracking Option,Tax Type,Budget Line,Reference,Status,Submitted By,Receipt ID");
    expect(lines[1]).toBe("2026-12-20,Engen,125.50,ZAR,Base card,FFBX card ••1234 (5060),Prayer & Worship,3010-020,Student Support - Entertainment / Hospitality,Schools,FFBX 26,NONE,Hospitality,HUB-11111111,approved,Ana D," + R1);
    expect(lines[2]).toContain(",' =Cash shop,50.00,ZAR,Cash,5160 CASHBOOK,");
    expect(lines[3]).toContain(",Personal reimbursement,Reimbursement,");
    expect(lines[3]).toContain(",REIM-7,");
  });
});
