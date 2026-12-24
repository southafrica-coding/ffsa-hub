import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const { mockOpenFinance, adminHolder } = vi.hoisted(() => ({ mockOpenFinance: vi.fn(), adminHolder: { admin: null as unknown } }));
vi.mock("@/lib/finance/receipts-access", () => ({
  openFinance: mockOpenFinance,
  isFinanceOpen: (r: Record<string, unknown>) => !("response" in r),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminHolder.admin }));

import { GET as funnel } from "./funnel/route";
import { GET as exportCsv } from "./export.csv/route";
import { amountMatches, matchesReceiptSearch, parseAmountQuery } from "./_search";

type Row = Record<string, unknown>;

/** Fake PostgREST that applies eq/gte/lte/in and records order + or calls. */
function fakeAdmin(tables: Record<string, Row[]>, log: { orders: Array<[string, unknown]>; ors: string[]; filters: Array<[string, string, unknown]> }) {
  return {
    from(table: string) {
      const rows = tables[table] ?? [];
      const preds: Array<(r: Row) => boolean> = [];
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = (c: string, v: unknown) => { preds.push((r) => r[c] === v); log.filters.push([table, "eq:" + c, v]); return chain; };
      chain.neq = (c: string, v: unknown) => { preds.push((r) => r[c] !== v); return chain; };
      chain.gte = (c: string, v: string) => { preds.push((r) => String(r[c]) >= v); log.filters.push([table, "gte:" + c, v]); return chain; };
      chain.lte = (c: string, v: string) => { preds.push((r) => String(r[c]) <= v); log.filters.push([table, "lte:" + c, v]); return chain; };
      chain.in = (c: string, vs: unknown[]) => { preds.push((r) => vs.includes(r[c])); return chain; };
      chain.or = (s: string) => { log.ors.push(s); return chain; };
      chain.order = (c: string, o: unknown) => { if (table === "department_receipts") log.orders.push([c, o]); return chain; };
      chain.limit = () => chain;
      const run = () => rows.filter((r) => preds.every((p) => p(r)));
      chain.maybeSingle = async () => ({ data: run()[0] ?? null, error: null });
      chain.then = (resolve: (v: unknown) => void) => resolve({ data: run(), error: null });
      return chain;
    },
  };
}

const D1 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const D2 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
let n = 0;
const receipt = (extra: Row = {}): Row => ({
  id: "r" + ++n, department_id: D1, submitted_by: "u-ana", amount_cents: 5000, currency: "ZAR", merchant: "Engen", receipt_date: "2026-12-20",
  storage_path: "x.jpg", category: "general", notes: null, decision_note: null, status: "submitted", payment_method: "base_card", payment_card_id: null,
  reimbursement_status: "not_applicable", is_duplicate_dismissed: false, potential_duplicate_of_id: null, source_channel: "hub", ocr_status: "done",
  created_at: "2026-12-20T08:00:00Z", budget_line_id: null, reimbursement_owed_to_user_id: null, ...extra,
});
const users = [
  { id: "u-ana", first_name: "Ana", last_name: "Dlamini", preferred_name: null, email: "ana@example.com" },
  { id: "u-ben", first_name: "Ben", last_name: "K", preferred_name: null, email: "ben.k@example.com" },
];

const newLog = () => ({ orders: [] as Array<[string, unknown]>, ors: [] as string[], filters: [] as Array<[string, string, unknown]> });
const get = (qs: string) => new Request("http://localhost/api/finance/receipts/funnel" + qs);

async function funnelIds(qs: string, rows: Row[], log = newLog()) {
  adminHolder.admin = fakeAdmin({ department_receipts: rows, users, staff_ministries: [{ id: D1, slug: "a", name: "A" }, { id: D2, slug: "b", name: "B" }] }, log);
  const res = await funnel(get(qs));
  return { res, body: res.status === 200 ? await res.json() : await res.json(), log };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockOpenFinance.mockResolvedValue({ supabase: {}, userId: "coreen", isFinanceStaff: true, isFinanceReader: true });
});

describe("funnel q search", () => {
  it("returns 401/403 from the finance read gate", async () => {
    mockOpenFinance.mockResolvedValue({ response: NextResponse.json({}, { status: 401 }) });
    expect((await funnel(get("?q=x"))).status).toBe(401);
  });

  it("matches vendor case-insensitively", async () => {
    const rows = [receipt({ merchant: "Woolworths" }), receipt({ merchant: "Engen" })];
    const { body } = await funnelIds("?stage=all&q=WOOLW", rows);
    expect(body.receipts.map((r: Row) => r.merchant)).toEqual(["Woolworths"]);
    expect(body.q).toBe("WOOLW");
  });

  it("matches notes and decision notes", async () => {
    const rows = [receipt({ notes: "Printer ink for office" }), receipt({ decision_note: "Missing VAT number" }), receipt({})];
    expect((await funnelIds("?stage=all&q=printer", rows)).body.receipts).toHaveLength(1);
    expect((await funnelIds("?stage=all&q=vat number", rows)).body.receipts).toHaveLength(1);
  });

  it("matches submitter name and email", async () => {
    const rows = [receipt({ submitted_by: "u-ana" }), receipt({ submitted_by: "u-ben" })];
    expect((await funnelIds("?stage=all&q=dlamini", rows)).body.receipts.map((r: Row) => r.submittedBy)).toEqual(["u-ana"]);
    expect((await funnelIds("?stage=all&q=BEN.K@", rows)).body.receipts.map((r: Row) => r.submittedBy)).toEqual(["u-ben"]);
  });

  it("matches amounts: 1245 finds 1245.xx, 1245.50 finds exactly 1245.50", async () => {
    const rows = [
      receipt({ merchant: "A", amount_cents: 124500 }),
      receipt({ merchant: "B", amount_cents: 124550 }),
      receipt({ merchant: "C", amount_cents: 12450 }),
      receipt({ merchant: "D", amount_cents: 1245000 }),
    ];
    expect((await funnelIds("?stage=all&q=1245", rows)).body.receipts.map((r: Row) => r.merchant).sort()).toEqual(["A", "B"]);
    expect((await funnelIds("?stage=all&q=1245.50", rows)).body.receipts.map((r: Row) => r.merchant)).toEqual(["B"]);
    expect((await funnelIds("?stage=all&q=" + encodeURIComponent("R 1,245.50"), rows)).body.receipts.map((r: Row) => r.merchant)).toEqual(["B"]);
    expect((await funnelIds("?stage=all&q=1245.5", rows)).body.receipts.map((r: Row) => r.merchant)).toEqual(["B"]);
  });

  it("rejects q longer than 100 characters", async () => {
    expect((await funnelIds("?q=" + "a".repeat(101), [receipt()])).res.status).toBe(400);
  });

  it("never sends q to PostgREST, even with filter syntax characters", async () => {
    for (const q of ["a,b", "foo.eq.bar", "test%_*()", ")(", "'\"", "back\\\\slash", "status.eq.approved,merchant.ilike.*"]) {
      const log = newLog();
      const { res, body } = await funnelIds("?stage=all&q=" + encodeURIComponent(q), [receipt({ merchant: "Woolworths" }), receipt({ merchant: "a,b store" })], log);
      expect(res.status).toBe(200);
      expect(log.ors).toEqual([]);
      expect(log.filters.filter(([t]) => t === "department_receipts")).toEqual([]);
      if (q === "a,b") expect(body.receipts.map((r: Row) => r.merchant)).toEqual(["a,b store"]);
      else expect(body.receipts).toHaveLength(0);
    }
  });
});

describe("funnel stage=all, ordering and counts", () => {
  it("stage=all returns every stage and asks for receipt_date DESC, created_at DESC", async () => {
    const rows = [receipt({ status: "needs_info" }), receipt({ status: "approved" }), receipt({ status: "rejected" }), receipt({ status: "synced_xero" })];
    const { body, log } = await funnelIds("?stage=all", rows);
    expect(body.stage).toBe("all");
    expect(body.receipts).toHaveLength(4);
    expect(log.orders).toEqual([["receipt_date", { ascending: false }], ["created_at", { ascending: false }]]);
    expect(body.counts.all).toEqual({ count: 4, amountCents: 20000 });
    expect(body.counts.needs_info.count).toBe(1);
    expect(body.counts.rejected.count).toBe(1);
  });

  it("combines q, stage=all, departmentId, from, to and paymentMethod; counts follow the non-stage filters", async () => {
    const rows = [
      receipt({ merchant: "Checkers", status: "approved", receipt_date: "2026-12-10", payment_method: "cash" }),
      receipt({ merchant: "Checkers", status: "submitted", receipt_date: "2026-12-12", payment_method: "cash" }),
      receipt({ merchant: "Checkers", status: "submitted", receipt_date: "2026-12-12", payment_method: "base_card" }),
      receipt({ merchant: "Checkers", status: "submitted", receipt_date: "2026-11-01", payment_method: "cash" }),
      receipt({ merchant: "Checkers", status: "submitted", receipt_date: "2026-12-12", payment_method: "cash", department_id: D2 }),
      receipt({ merchant: "Engen", status: "submitted", receipt_date: "2026-12-12", payment_method: "cash" }),
    ];
    const { body, log } = await funnelIds("?stage=all&q=checkers&departmentId=" + D1 + "&from=2026-12-01&to=2026-12-31&paymentMethod=cash", rows);
    expect(body.receipts).toHaveLength(2);
    expect(body.page.total).toBe(2);
    expect(body.counts.all.count).toBe(2);
    expect(body.counts.approved.count).toBe(1);
    expect(body.counts.submitted.count).toBe(1);
    expect(log.filters).toEqual(expect.arrayContaining([
      ["department_receipts", "eq:department_id", D1],
      ["department_receipts", "gte:receipt_date", "2026-12-01"],
      ["department_receipts", "lte:receipt_date", "2026-12-31"],
      ["department_receipts", "eq:payment_method", "cash"],
    ]));
    const submittedOnly = await funnelIds("?stage=submitted&q=checkers&departmentId=" + D1 + "&from=2026-12-01&to=2026-12-31&paymentMethod=cash", rows);
    expect(submittedOnly.body.receipts).toHaveLength(1);
    expect(submittedOnly.body.counts.all.count).toBe(2);
  });

  it("rejects an invalid stage", async () => {
    expect((await funnelIds("?stage=bogus", [receipt()])).res.status).toBe(400);
  });
});

describe("export.csv shares q", () => {
  it("filters exported rows by q (vendor, submitter, amount) and ignores filter syntax", async () => {
    const rows = [receipt({ merchant: "Woolworths", amount_cents: 124550 }), receipt({ merchant: "Engen", submitted_by: "u-ben" }), receipt({ merchant: "Spar" })];
    const run = async (qs: string) => {
      const log = newLog();
      adminHolder.admin = fakeAdmin({ department_receipts: rows, users, staff_ministries: [] }, log);
      const res = await exportCsv(new Request("http://localhost/api/finance/receipts/export.csv" + qs));
      return { res, text: await res.text(), log };
    };
    const a = await run("?q=woolw");
    expect(a.text.trim().split("\r\n")).toHaveLength(2);
    expect(a.text).toContain("Woolworths");
    const b = await run("?q=ben.k@");
    expect(b.text).toContain("Engen");
    expect(b.text).not.toContain("Spar");
    const c = await run("?q=1245.50");
    expect(c.text).toContain("Woolworths");
    expect(c.text.trim().split("\r\n")).toHaveLength(2);
    const d = await run("?q=" + encodeURIComponent("x,status.eq.approved)"));
    expect(d.text.trim().split("\r\n")).toHaveLength(1);
    expect(d.log.ors).toEqual([]);
    expect((await run("?q=" + "a".repeat(101))).res.status).toBe(400);
  });
});

describe("search helpers", () => {
  it("parses amount queries", () => {
    expect(parseAmountQuery("1245")).toEqual({ rands: "1245", decimals: null });
    expect(parseAmountQuery("R 1,245.50")).toEqual({ rands: "1245", decimals: "50" });
    expect(parseAmountQuery("1245,5")).toEqual({ rands: "1245", decimals: "5" });
    expect(parseAmountQuery("engen")).toBeNull();
  });
  it("matches amounts sensibly", () => {
    expect(amountMatches(124500, "1245")).toBe(true);
    expect(amountMatches(124550, "1245")).toBe(true);
    expect(amountMatches(1245000, "1245")).toBe(false);
    expect(amountMatches(124500, "1245.50")).toBe(false);
    expect(amountMatches(124550, "1245.50")).toBe(true);
  });
  it("matches text fields case-insensitively", () => {
    expect(matchesReceiptSearch({ merchant: "ENGEN", amount_cents: 1, submitted_by: "u" }, "engen")).toBe(true);
    expect(matchesReceiptSearch({ merchant: "x", notes: "Team Lunch", amount_cents: 1, submitted_by: "u" }, "lunch")).toBe(true);
    expect(matchesReceiptSearch({ merchant: "x", amount_cents: 1, submitted_by: "u" }, "ana", { name: "Ana D", email: null })).toBe(true);
  });
});
