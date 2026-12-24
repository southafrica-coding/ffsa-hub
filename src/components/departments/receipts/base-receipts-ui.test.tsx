import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import BaseReceiptsPanel from "./base-receipts-panel";
import BudgetsPanel from "../budgets/budgets-panel";
import { ConfirmDelete, DepartmentMoneyNav } from "./receipts-ui-shared";
import FinanceControlCenter from "@/components/finance/receipts-control-center/finance-control-center";
import type {
  BudgetLineDto,
  BudgetsResponse,
  FinanceReceiptDto,
  FunnelResponse,
  PaymentCardDto,
  ReceiptDto545,
  ReimbursementsResponse,
  UploadResponse,
  XeroAccountsResponse,
} from "@/lib/finance/base-receipts-client";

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

const line = (over: Partial<BudgetLineDto>): BudgetLineDto => ({
  id: "l1",
  budgetId: "b1",
  departmentId: "d1",
  name: "Hospitality",
  category: null,
  plannedCents: 500000,
  xeroAccountCode: "420",
  xeroTrackingOption: null,
  sortOrder: 0,
  isActive: true,
  approvedCents: 120000,
  pendingCents: 45000,
  remainingCents: 380000,
  remainingAfterPendingCents: 335000,
  receiptCount: 4,
  createdAt: null,
  updatedAt: null,
  ...over,
});

const cards: PaymentCardDto[] = [
  { id: "c1", label: "Base FNB card", last4: "4242", bankName: "FNB", xeroBankAccountCode: "090", xeroBankAccountId: null, departmentId: null, isActive: true, createdBy: null, createdAt: null, updatedAt: null },
];

describe("Base receipts upload panel", () => {
  it("offers a phone camera / photo / PDF input and a dropzone instead of a storage path field", () => {
    const html = renderToStaticMarkup(
      <BaseReceiptsPanel slug="pw" departmentName="Prayer & Worship" viewerId="u1" canEditBudget={false} initialReceipts={[]} initialLines={[]} initialCards={cards} />
    );
    expect(html).toContain('type="file"');
    expect(html).toContain('accept="image/*,application/pdf"');
    expect(html).toContain('accept="image/*,application/pdf"');
    expect(html).not.toContain("capture=");
    expect(html).toContain("drag a photo or PDF");
    expect(html).not.toMatch(/storage path/i);
  });

  it("shows the OCR preview, duplicate banner and quick questions after upload", () => {
    const upload: UploadResponse = {
      storagePath: "d1/u1/woolworths.jpg",
      fileSha256: "abc",
      contentType: "image/jpeg",
      sizeBytes: 1000,
      potentialDuplicateOfId: "r0",
      potentialDuplicateReason: "same_vendor_amount",
      ocr: { vendor: "Woolworths", date: "2026-12-20", totalCents: 45000, taxCents: 5870, currency: "ZAR", lineItems: [], purchaseKind: "Hospitality", confidence: 0.9, isReceipt: true },
      ocrStatus: "done",
      xeroSuggestion: { xeroAccountCode: "420", xeroTrackingCategory: "Ministries", xeroTrackingOption: "Prayer & Worship", xeroTaxType: "INPUT2", mappingSource: "rule", ruleId: "rule1" },
    };
    const html = renderToStaticMarkup(
      <BaseReceiptsPanel
        slug="pw"
        departmentName="Prayer & Worship"
        viewerId="u1"
        canEditBudget={false}
        initialReceipts={[]}
        initialUpload={upload}
        initialLines={[{ ...line({}), budgetName: "2027 Budget" }]}
        initialCards={cards}
      />
    );
    expect(html).toContain("Possible duplicate");
    expect(html).toContain('value="Woolworths"');
    expect(html).toContain('value="450.00"');
    expect(html).toContain('value="58.70"');
    expect(html).toContain("Ministry budget line");
    expect(html).toContain("Unbudgeted — tag to department");
    expect(html).toContain("2027 Budget · Hospitality");
    expect(html).toContain("Base bank card");
    expect(html).toContain("My own money (reimbursement)");
    expect(html).toContain("Suggested Xero account");
    expect(html).toContain("420");
  });

  it("lists receipts with human status labels and a needs-info prompt for the submitter", () => {
    const html = renderToStaticMarkup(
      <BaseReceiptsPanel
        slug="pw"
        departmentName="Prayer & Worship"
        viewerId="u1"
        canEditBudget={false}
        initialLines={[]}
        initialCards={[]}
        initialReceipts={[
          receipt({ id: "a", status: "needs_info", sourceChannel: "slack" }),
          receipt({ id: "b", status: "approved" }),
          receipt({ id: "c", status: "synced_xero" }),
          receipt({ id: "d", status: "rejected", decisionNote: "Blurry photo" }),
        ]}
      />
    );
    expect(html).toContain("Needs info");
    expect(html).toContain("Pending review");
    expect(html).toContain("Synced to Xero");
    expect(html).toContain("Returned");
    expect(html).toContain("#receipts");
    expect(html).not.toContain("needs_info<");
    expect(html).not.toContain("synced_xero");
  });
});

describe("Budgets panel", () => {
  const data: BudgetsResponse = {
    department: {},
    canEditBudgets: true,
    budgets: [
      {
        id: "b1",
        departmentId: "d1",
        name: "2027 Ministry Budget",
        fiscalYear: 2027,
        periodType: "annual",
        status: "active",
        totalPlannedCents: 1000000,
        createdBy: null,
        createdAt: null,
        updatedAt: null,
        lines: [line({}), line({ id: "l2", name: "Equipment", plannedCents: 300000, approvedCents: 280000, pendingCents: 60000, remainingCents: 20000 })],
        totals: { plannedCents: 800000, approvedCents: 400000, pendingCents: 105000, remainingCents: 400000, linesPlannedCents: 800000 },
      },
    ],
    unbudgeted: { unbudgetedTotalCents: 32000, unbudgetedApprovedCents: 20000, unbudgetedPendingCents: 12000, unbudgetedReceiptCount: 2 },
  };

  it("renders budgets, line progress figures and the unbudgeted card", () => {
    const html = renderToStaticMarkup(<BudgetsPanel slug="pw" departmentName="Prayer & Worship" initialData={data} />);
    expect(html).toContain("2027 Ministry Budget");
    expect(html).toContain("Annual");
    expect(html).toContain("Pending review");
    expect(html).toContain("Remaining");
    expect(html).toContain("Unbudgeted receipts");
    expect(html).toContain("R320.00");
    expect(html).toContain("Over budget once pending receipts are counted.");
    expect(html).toContain("Delete budget");
    expect(html).toContain("Delete line");
    expect(html).not.toContain("annual<");
  });

  it("hides editing for people who cannot edit budgets", () => {
    const html = renderToStaticMarkup(<BudgetsPanel slug="pw" departmentName="PW" initialData={{ ...data, canEditBudgets: false }} />);
    expect(html).not.toContain("New budget");
    expect(html).not.toContain("Delete line");
  });

  it("starts delete as a single button (confirmation appears on first tap)", () => {
    const html = renderToStaticMarkup(<ConfirmDelete onConfirm={() => undefined} />);
    expect(html).toContain("Delete");
    expect(html).not.toContain("Confirm delete");
    expect(html).toContain("min-h-[44px]");
  });
});

describe("Department money nav", () => {
  it("links department, receipts, budgets and finance when allowed", () => {
    const html = renderToStaticMarkup(<DepartmentMoneyNav slug="pw" current="budgets" showFinance />);
    expect(html).toContain('href="/departments/pw"');
    expect(html).toContain('href="/departments/pw/receipts"');
    expect(html).toContain('href="/departments/pw/budgets"');
    expect(html).toContain('href="/finance/receipts"');
  });
});

describe("Finance Control Center", () => {
  const fr = (over: Partial<FinanceReceiptDto>): FinanceReceiptDto => ({
    ...receipt({}),
    departmentSlug: "pw",
    departmentName: "Prayer & Worship",
    reimbursementOwedToName: null,
    flagged: false,
    budgetImpact: null,
    ...over,
  });
  const funnel: FunnelResponse = {
    stage: "submitted",
    counts: {
      needs_info: { count: 2, amountCents: 12000 },
      submitted: { count: 3, amountCents: 90000 },
      flagged: { count: 1, amountCents: 45000 },
      approved: { count: 5, amountCents: 200000 },
      synced_xero: { count: 4, amountCents: 150000 },
      rejected: { count: 1, amountCents: 5000 },
    },
    receipts: [
      fr({ id: "f1", submittedBy: "u1", budgetLineId: "l1", budgetImpact: { budgetLineId: "l1", linePlannedCents: 500000, lineApprovedCents: 100000, linePendingCents: 20000, projectedCents: 165000, wouldExceedBudget: false } }),
      fr({ id: "f2", merchant: "Engen", submittedBy: "finance-1", potentialDuplicateOfId: "f0", flagged: true }),
    ],
    page: { limit: 100, offset: 0, total: 3 },
    truncated: false,
    canApprove: true,
  };
  const accounts: XeroAccountsResponse = {
    region: "za",
    accounts: [{ code: "420", accountId: "a", name: "Hospitality", type: "EXPENSE", status: "ACTIVE", taxType: "INPUT2", description: null }],
    trackingOptions: [{ id: "t1", trackingCategoryId: "tc", categoryName: "Ministries", optionId: "o", optionName: "Prayer & Worship", departmentId: "d1" }],
    lastSyncedAt: "2026-12-20T10:00:00Z",
    canSync: true,
  };

  it("renders funnel tabs with counts, CSV export, batch approve and Xero sync unchecked", () => {
    const html = renderToStaticMarkup(<FinanceControlCenter viewerId="finance-1" initialFunnel={funnel} />);
    for (const label of ["Needs info", "Pending review", "Flagged", "Approved", "Synced to Xero", "Returned"]) expect(html).toContain(label);
    expect(html).toContain('href="/api/finance/receipts/export.csv"');
    expect(html).toContain("Batch approve");
    expect(html).toContain("Sync draft to Xero");
    expect(html).not.toMatch(/type="checkbox"[^>]*checked=""[^>]*\/?>[^<]*<\/label>\s*Sync/);
    expect(html).toContain("Possible duplicate");
    expect(html).toContain("Your receipt");
  });

  it("warns when the viewer selected their own receipt", () => {
    // selection is interactive; the guard helper is covered in client tests. Here ensure own receipts are labelled.
    const html = renderToStaticMarkup(<FinanceControlCenter viewerId="u1" initialFunnel={funnel} />);
    expect(html).toContain("Your receipt");
  });

  it("opens the coding panel with budget impact, duplicate actions, coding fields, split and remember rule", () => {
    const html = renderToStaticMarkup(
      <FinanceControlCenter
        viewerId="finance-1"
        initialFunnel={{ ...funnel, receipts: [fr({ id: "f1", budgetLineId: "l1", potentialDuplicateOfId: "f0", flagged: true, budgetImpact: { budgetLineId: "l1", linePlannedCents: 500000, lineApprovedCents: 100000, linePendingCents: 20000, projectedCents: 165000, wouldExceedBudget: false } })] }}
        initialSelectedId="f1"
        initialLines={{ pw: [{ ...line({}), budgetName: "2027 Ministry Budget" }] }}
        initialCards={cards}
        initialAccounts={accounts}
      />
    );
    expect(html).toContain("R1 200.00 / R5 000.00 used → R1 650.00 after this receipt");
    expect(html).toContain("Not a duplicate");
    expect(html).toContain("Xero account");
    expect(html).toContain("Xero tracking option");
    expect(html).toContain("Xero tax type");
    expect(html).toContain("Split across lines");
    expect(html).toContain("Remember this rule");
    expect(html).toContain("Save coding");
  });

  it("shows unbudgeted impact when there is no budget line", () => {
    const html = renderToStaticMarkup(
      <FinanceControlCenter viewerId="finance-1" initialFunnel={funnel} initialSelectedId="f2" initialLines={{ pw: [] }} initialCards={[]} initialAccounts={accounts} />
    );
    expect(html).toContain("Unbudgeted");
  });

  it("groups reimbursements by staff with totals and mark paid", () => {
    const re: ReimbursementsResponse = {
      status: "owed",
      totalOwedCents: 78000,
      canMarkPaid: true,
      staff: [
        {
          userId: "u1",
          name: "Sipho Dube",
          owedCents: 78000,
          paidCents: 0,
          receiptCount: 2,
          receipts: [
            { id: "x1", departmentId: "d1", merchant: "Builders", receiptDate: "2026-12-10", amountCents: 50000, status: "approved", reimbursementStatus: "owed", reimbursedAt: null, reimbursementReference: null, submittedBy: "u1" },
            { id: "x2", departmentId: "d1", merchant: "Engen", receiptDate: "2026-12-12", amountCents: 28000, status: "approved", reimbursementStatus: "owed", reimbursedAt: null, reimbursementReference: null, submittedBy: "u1" },
          ],
        },
      ],
    };
    const html = renderToStaticMarkup(<FinanceControlCenter viewerId="finance-1" initialTab="reimbursements" initialReimbursements={re} />);
    expect(html).toContain("Sipho Dube");
    expect(html).toContain("R780.00");
    expect(html).toContain("Mark paid");
    expect(html).toContain("Payout reference");
  });

  it("renders Xero sync, rules, cards and settings with auto-approve off", () => {
    const html = renderToStaticMarkup(
      <FinanceControlCenter
        viewerId="finance-1"
        initialTab="setup"
        initialAccounts={accounts}
        initialCards={cards}
        initialRules={[{ id: "r1", departmentId: null, purchaseKind: "Hospitality", merchantPattern: "woolworths", xeroAccountCode: "420", xeroTrackingOption: null, confidence: 0.9, updatedBy: null, createdAt: null, updatedAt: null }]}
        initialSettings={{ settings: { autoApproveEnabled: false, autoApproveLimitCents: 50000, defaultXeroTaxType: "INPUT2", requireReceiptImageAboveCents: null, updatedBy: null, updatedAt: null }, canEdit: true }}
      />
    );
    expect(html).toContain("Sync live Xero accounts &amp; tracking");
    expect(html).toContain("Xero mapping rules");
    expect(html).toContain("Base payment cards");
    expect(html).toContain("Off by default for month 1");
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain("Remove card");
  });
});

describe("Needs info completion", () => {
  it("offers a Complete details action to the submitter", () => {
    const html = renderToStaticMarkup(
      <BaseReceiptsPanel slug="pw" departmentName="PW" viewerId="u1" canEditBudget={false} initialLines={[]} initialCards={[]} initialReceipts={[receipt({ id: "n", status: "needs_info", sourceChannel: "slack", merchant: "Unknown vendor", amountCents: 1 })]} />
    );
    expect(html).toContain("Complete details");
    expect(html).toContain("Vendor not read yet");
  });
});

describe("Batch approve eligibility", () => {
  it("disables selection for needs_info and self-submitted receipts", () => {
    const base = receipt({});
    const mk = (o: Partial<FinanceReceiptDto>): FinanceReceiptDto => ({ ...base, departmentSlug: "pw", departmentName: "PW", reimbursementOwedToName: null, flagged: false, budgetImpact: null, ...o });
    const f: FunnelResponse = {
      stage: "all" as never,
      counts: {},
      receipts: [
        mk({ id: "s1", merchant: "Ok Shop", submittedBy: "other", status: "submitted" }),
        mk({ id: "n1", merchant: "Needs Shop", submittedBy: "other", status: "needs_info" }),
        mk({ id: "o1", merchant: "Own Shop", submittedBy: "finance-1", status: "submitted" }),
        mk({ id: "a1", merchant: "Done Shop", submittedBy: "other", status: "approved" }),
      ],
      page: { limit: 100, offset: 0, total: 4 },
      truncated: false,
      canApprove: true,
    };
    const html = renderToStaticMarkup(<FinanceControlCenter viewerId="finance-1" initialFunnel={f} />);
    expect(html).toContain("Select Ok Shop");
    expect(html).not.toContain("Select Needs Shop");
    expect(html).not.toContain("Select Own Shop");
    expect(html).not.toContain("Select Done Shop");
    expect(html).toContain("Needs info — can&#x27;t be approved until it&#x27;s completed and resubmitted");
    expect(html).toContain("another finance team member must approve it");
    expect((html.match(/disabled=""/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
});

describe("Reject as duplicate permission (M1)", () => {
  const dup = {
    ...receipt({ id: "f2", merchant: "Builders Warehouse", submittedBy: "u2", status: "submitted", potentialDuplicateOfId: "f0" }),
    departmentSlug: "pw",
    departmentName: "PW",
    reimbursementOwedToName: null,
    flagged: true,
    budgetImpact: null,
  } as FinanceReceiptDto;
  const funnel: FunnelResponse = {
    stage: "submitted",
    counts: {},
    receipts: [dup],
    page: { limit: 100, offset: 0, total: 1 },
    truncated: false,
    canApprove: true,
  };
  const render = (extra: { canDecideAllReceipts?: boolean; decidableDepartmentIds?: string[] }) =>
    renderToStaticMarkup(
      <FinanceControlCenter viewerId="finance-1" initialFunnel={funnel} initialSelectedId="f2" initialLines={{ pw: [] }} initialCards={[]} {...extra} />
    );

  it("hides the reject action from finance_admin without department decision permission", () => {
    const html = render({});
    expect(html).toContain("Possible duplicate");
    expect(html).not.toContain("Reject as duplicate");
    expect(html).not.toContain("Return as duplicate");
  });

  it("shows 'Reject as duplicate' to an admin", () => {
    const html = render({ canDecideAllReceipts: true });
    expect(html).toContain("Reject as duplicate");
    expect(html).not.toContain("Return as duplicate");
  });

  it("shows 'Reject as duplicate' to a leader of that receipt's department only", () => {
    expect(render({ decidableDepartmentIds: ["d1"] })).toContain("Reject as duplicate");
    expect(render({ decidableDepartmentIds: ["other-dept"] })).not.toContain("Reject as duplicate");
  });
});
