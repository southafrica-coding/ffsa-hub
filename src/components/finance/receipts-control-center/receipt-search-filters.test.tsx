import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import FinanceControlCenter from "./finance-control-center";
import ReceiptSearchBar from "./receipt-search-bar";
import {
  EMPTY_FILTERS,
  activeFilterCount,
  applyClientFilters,
  exportSearchUrl,
  funnelSearchUrl,
  receiptMatchesQuery,
  serverAppliedQuery,
} from "./receipt-search-filters";
import type { FinanceReceiptDto, FunnelResponse, PaymentCardDto, ReceiptDto545 } from "@/lib/finance/base-receipts-client";

const receipt = (over: Partial<ReceiptDto545>): ReceiptDto545 => ({
  id: "r1",
  departmentId: "d1",
  submittedBy: "u1",
  submittedByName: "Sipho Dube",
  amountCents: 45000,
  currency: "ZAR",
  merchant: "Woolworths",
  receiptDate: "2026-12-20",
  storagePath: "d1/u1/woolworths.jpg",
  category: "Hospitality",
  notes: null,
  status: "submitted",
  reviewedBy: null,
  reviewedAt: null,
  decisionNote: null,
  xeroRef: null,
  xeroSyncedAt: null,
  createdAt: "2026-12-20T10:00:00Z",
  ...over,
});
const fr = (over: Partial<FinanceReceiptDto>): FinanceReceiptDto => ({
  ...receipt({}),
  departmentSlug: "pw",
  departmentName: "Prayer & Worship",
  reimbursementOwedToName: null,
  flagged: false,
  budgetImpact: null,
  ...over,
});
const cards: PaymentCardDto[] = [
  { id: "c1", label: "FFBX FNB card", last4: "4242", bankName: "FNB", xeroBankAccountCode: "5060", xeroBankAccountId: null, departmentId: null, isActive: true, createdBy: null, createdAt: null, updatedAt: null },
];
const funnel: FunnelResponse = {
  stage: "submitted",
  counts: {
    needs_info: { count: 1, amountCents: 1000 },
    submitted: { count: 3, amountCents: 234900 },
    flagged: { count: 0, amountCents: 0 },
    approved: { count: 2, amountCents: 20000 },
    synced_xero: { count: 1, amountCents: 5000 },
    rejected: { count: 0, amountCents: 0 },
  },
  receipts: [
    fr({ id: "a", merchant: "Woolworths", amountCents: 45000, notes: "Team lunch", paymentMethod: "base_card", paymentCardId: "c1" }),
    fr({ id: "b", merchant: "Engen", amountCents: 60000, submittedByName: "Thandi Mokoena", paymentMethod: "cash", receiptDate: "2026-12-10" }),
    fr({ id: "c", merchant: "Builders Warehouse", amountCents: 129900, departmentId: "d2", departmentName: "Media", paymentMethod: "personal_reimbursement", receiptDate: "2026-11-30" }),
  ],
  page: { limit: 100, offset: 0, total: 3 },
  truncated: false,
  canApprove: true,
};
const departments = [
  { id: "d1", name: "Prayer & Worship" },
  { id: "d2", name: "Media" },
];
const render = (extra: Record<string, unknown> = {}) =>
  renderToStaticMarkup(<FinanceControlCenter viewerId="finance-1" initialFunnel={funnel} initialCards={cards} initialDepartments={departments} {...extra} />);
const exportHref = (html: string) => {
  const m = html.match(/href="([^"]*export\.csv[^"]*)"/);
  return m ? m[1].replace(/&amp;/g, "&") : null;
};

describe("Finance receipts search & filters: URL params", () => {
  it("builds the funnel URL with stage, q, departmentId, from, to and paymentMethod", () => {
    expect(funnelSearchUrl("submitted", EMPTY_FILTERS)).toBe("/api/finance/receipts/funnel?stage=submitted");
    expect(
      funnelSearchUrl("all", { q: "engen", departmentId: "d2", from: "2026-11-01", to: "2026-12-31", paymentMethod: "personal_reimbursement" })
    ).toBe("/api/finance/receipts/funnel?stage=all&departmentId=d2&from=2026-11-01&to=2026-12-31&paymentMethod=personal_reimbursement&q=engen");
  });

  it("uses the exact payment method enum values", () => {
    for (const pm of ["base_card", "cash", "personal_reimbursement"] as const) {
      expect(funnelSearchUrl("all", { ...EMPTY_FILTERS, paymentMethod: pm })).toContain("paymentMethod=" + pm);
    }
  });

  it("builds the Export CSV URL with the same filters and maps the stage to the export status", () => {
    const f = { q: "woolworths", departmentId: "d1", from: "2026-12-01", to: "2026-12-31", paymentMethod: "base_card" as const };
    expect(exportSearchUrl("approved", f)).toBe(
      "/api/finance/receipts/export.csv?stage=approved&departmentId=d1&from=2026-12-01&to=2026-12-31&paymentMethod=base_card&q=woolworths&status=approved"
    );
    expect(exportSearchUrl("all", EMPTY_FILTERS)).toBe("/api/finance/receipts/export.csv?stage=all");
  });

  it("counts active secondary filters (date range counts once)", () => {
    expect(activeFilterCount(EMPTY_FILTERS)).toBe(0);
    expect(activeFilterCount({ ...EMPTY_FILTERS, departmentId: "d1", from: "2026-12-01", to: "2026-12-31", paymentMethod: "cash" })).toBe(3);
  });
});

describe("Finance receipts search & filters: client-side fallback", () => {
  const list = funnel.receipts;
  it("matches vendor, note, submitter name, department and card label", () => {
    expect(applyClientFilters(list, { ...EMPTY_FILTERS, q: "woolw" }).map((r) => r.id)).toEqual(["a"]);
    expect(applyClientFilters(list, { ...EMPTY_FILTERS, q: "team lunch" }).map((r) => r.id)).toEqual(["a"]);
    expect(applyClientFilters(list, { ...EMPTY_FILTERS, q: "thandi" }).map((r) => r.id)).toEqual(["b"]);
    expect(applyClientFilters(list, { ...EMPTY_FILTERS, q: "media" }).map((r) => r.id)).toEqual(["c"]);
    expect(applyClientFilters(list, { ...EMPTY_FILTERS, q: "ffbx" }, { cardLabel: (id) => (id === "c1" ? "FFBX FNB card 4242" : null) }).map((r) => r.id)).toEqual(["a"]);
  });

  it("matches raw and formatted amounts", () => {
    expect(receiptMatchesQuery(list[0], "450")).toBe(true);
    expect(receiptMatchesQuery(list[0], "450.00")).toBe(true);
    expect(receiptMatchesQuery(list[2], "R1 299")).toBe(true);
    expect(receiptMatchesQuery(list[1], "450")).toBe(false);
  });

  it("filters by department, payment method and date range", () => {
    expect(applyClientFilters(list, { ...EMPTY_FILTERS, departmentId: "d2" }).map((r) => r.id)).toEqual(["c"]);
    expect(applyClientFilters(list, { ...EMPTY_FILTERS, paymentMethod: "cash" }).map((r) => r.id)).toEqual(["b"]);
    expect(applyClientFilters(list, { ...EMPTY_FILTERS, from: "2026-12-01", to: "2026-12-15" }).map((r) => r.id)).toEqual(["b"]);
  });
});

describe("Finance receipts search & filters: rendering", () => {
  it("shows a prominent search input, a Filters toggle, an All stage and Export CSV", () => {
    const html = render();
    expect(html).toContain('placeholder="Search vendor, note, person, or amount…"');
    expect(html).toContain(">Filters<");
    expect(html).toContain(">All<");
    expect(html).toContain("Export CSV");
    expect(html).not.toContain("Clear filters");
    expect(html).not.toContain("All departments");
    expect(exportHref(html)).toBe("/api/finance/receipts/export.csv");
  });

  it("expands Department, From, To and Payment method filters", () => {
    const html = render({ initialFiltersOpen: true });
    expect(html).toContain("All departments");
    expect(html).toContain(">Media<");
    expect(html).toContain(">From<");
    expect(html).toContain(">To<");
    expect(html).toContain("Payment method");
    expect(html).toContain('value="base_card"');
    expect(html).toContain('value="cash"');
    expect(html).toContain('value="personal_reimbursement"');
    expect(html).toContain(">Reimbursement<");
  });

  it("filters the loaded list instantly by search text and offers a clear search button", () => {
    const html = render({ initialFilters: { q: "engen" } });
    expect(html).toContain("Engen");
    expect(html).not.toContain(">Woolworths<");
    expect(html).not.toContain("Builders Warehouse");
    expect(html).toContain('aria-label="Clear search"');
    expect(html).toContain("Clear filters");
  });

  it("shows the active filter count badge, Clear filters, and passes filters to Export CSV", () => {
    const html = render({ initialFilters: { departmentId: "d2", paymentMethod: "personal_reimbursement" } });
    expect(html).toContain("Filters · 2");
    expect(html).toContain("Clear filters");
    expect(html).toContain("Builders Warehouse");
    expect(html).not.toContain("Engen");
    expect(exportHref(html)).toBe("/api/finance/receipts/export.csv?stage=submitted&departmentId=d2&paymentMethod=personal_reimbursement&status=submitted");
  });

  it("shows a helpful empty state with Clear filters when nothing matches", () => {
    const html = render({ initialFilters: { q: "no-such-vendor" } });
    expect(html).toContain("No receipts match “no-such-vendor” in this stage. Try “All” to search every stage.");
    expect((html.match(/Clear filters/g) ?? []).length).toBe(2);
  });

  it("searches across all stages with the All stage and exports stage=all", () => {
    const html = render({ initialStage: "all", initialFunnel: { ...funnel, stage: "all" }, initialFilters: { q: "woolw" } });
    expect(html).toContain("Woolworths");
    expect(exportHref(html)).toBe("/api/finance/receipts/export.csv?stage=all&q=woolw");
    expect(html).not.toContain("Try “All” to search every stage");
  });

  it("renders the search bar controls with 44px tap targets", () => {
    const html = renderToStaticMarkup(
      <ReceiptSearchBar filters={{ ...EMPTY_FILTERS, q: "x" }} onChange={() => {}} onClear={() => {}} departments={departments} filtersOpen onToggleFilters={() => {}} />
    );
    expect(html).toContain("min-h-[44px]");
    expect(html).not.toContain("overflow-x-hidden");
  });
});

describe("Finance receipts search & filters: B1 server-applied q and N3 max length", () => {
  // Receipt "a" is matched by the server on fields the row payload doesn't carry (submitter email)
  // or that the client fallback previously ignored (decision note).
  const serverMatched = { ...funnel, receipts: [fr({ id: "a", merchant: "Woolworths", amountCents: 45000, decisionNote: "Please attach the slip photo" })] };

  it("matches decisionNote in the client-side fallback", () => {
    const list = [fr({ id: "a", merchant: "Woolworths", decisionNote: "Please attach the slip photo" }), fr({ id: "b", merchant: "Engen" })];
    expect(applyClientFilters(list, { ...EMPTY_FILTERS, q: "slip photo" }).map((r) => r.id)).toEqual(["a"]);
  });

  it("detects when the funnel response echoes the applied q", () => {
    expect(serverAppliedQuery({ ...funnel, q: "slip photo" }, " slip photo ")).toBe(true);
    expect(serverAppliedQuery({ ...funnel, q: null }, "slip photo")).toBe(false);
    expect(serverAppliedQuery(funnel, "slip photo")).toBe(false);
    expect(serverAppliedQuery({ ...funnel, q: "other" }, "slip photo")).toBe(false);
    expect(serverAppliedQuery({ ...funnel, q: null }, "")).toBe(false);
  });

  it("keeps server-matched rows when the funnel response echoes the matching q", () => {
    const decision = render({ initialFunnel: { ...serverMatched, q: "slip photo" }, initialFilters: { q: "slip photo" } });
    expect(decision).toContain("Woolworths");
    expect(decision).not.toContain("No receipts match");
    const email = render({ initialFunnel: { ...serverMatched, q: "sipho@example" }, initialFilters: { q: "sipho@example" } });
    expect(email).toContain("Woolworths");
    expect(email).not.toContain("No receipts match");
  });

  it("still applies the other client filters when the server applied q", () => {
    const html = render({ initialFunnel: { ...serverMatched, q: "slip photo" }, initialFilters: { q: "slip photo", departmentId: "d2" } });
    expect(html).not.toContain(">Woolworths<");
    expect(html).toContain("No receipts match");
  });

  it("still narrows rows on the client when the response echoes q: null or omits q", () => {
    for (const extra of [{ q: null }, {}]) {
      const html = render({ initialFunnel: { ...funnel, ...extra }, initialFilters: { q: "engen" } });
      expect(html).toContain("Engen");
      expect(html).not.toContain(">Woolworths<");
      expect(html).not.toContain("Builders Warehouse");
    }
    const none = render({ initialFunnel: { ...serverMatched, q: null }, initialFilters: { q: "sipho@example" } });
    expect(none).toContain("No receipts match");
  });

  it("limits the search input and the q sent to the API to 100 characters", () => {
    const html = render();
    expect(html).toMatch(/<input[^>]*type="search"[^>]*maxLength="100"|<input[^>]*maxLength="100"[^>]*type="search"/);
    const long = "x".repeat(150);
    expect(new URL("http://h" + funnelSearchUrl("all", { ...EMPTY_FILTERS, q: long })).searchParams.get("q")).toHaveLength(100);
    expect(new URL("http://h" + exportSearchUrl("all", { ...EMPTY_FILTERS, q: long })).searchParams.get("q")).toHaveLength(100);
  });
});
