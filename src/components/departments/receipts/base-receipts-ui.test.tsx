import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import BaseReceiptsPanel from "./base-receipts-panel";
import BudgetsPanel from "../budgets/budgets-panel";
import { ConfirmDelete, DepartmentMoneyNav } from "./receipts-ui-shared";
import FinanceControlCenter from "@/components/finance/receipts-control-center/finance-control-center";
import FinanceReturnActions from "@/components/finance/receipts-control-center/finance-return-actions";
import ReceiptFilePreview from "./receipt-file-preview";
import DepartmentReceiptPreviewToggle from "./department-receipt-preview-toggle";
import { groupTrackingOptions } from "@/components/finance/receipts-control-center/coding-declutter";
import type {
  BudgetLineDto,
  BudgetsResponse,
  FinanceReceiptDto,
  FunnelResponse,
  PaymentCardDto,
  ReceiptDto545,
  ReimbursementsResponse,
  ReceiptFileUrlResponse,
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
    expect(html).not.toContain("Xero tax type");
    expect(html).toContain("Split this receipt");
    expect(html).toContain("More options");
    expect(html).not.toContain("Remember this rule");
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

describe("Finance return for info / reject", () => {
  const mk = (over: Partial<FinanceReceiptDto>): FinanceReceiptDto => ({
    ...receipt({}),
    departmentSlug: "pw",
    departmentName: "PW",
    reimbursementOwedToName: null,
    flagged: false,
    budgetImpact: null,
    ...over,
  });
  const dup = mk({ id: "f2", merchant: "Builders Warehouse", submittedBy: "u2", status: "submitted", potentialDuplicateOfId: "f0", flagged: true });
  const funnel = (r: FinanceReceiptDto, canApprove = true): FunnelResponse => ({
    stage: "submitted",
    counts: {},
    receipts: [r],
    page: { limit: 100, offset: 0, total: 1 },
    truncated: false,
    canApprove,
  });
  const render = (r: FinanceReceiptDto, extra: Record<string, unknown> = {}, viewerId = "finance-admin-1", canApprove = true) =>
    renderToStaticMarkup(
      <FinanceControlCenter viewerId={viewerId} initialFunnel={funnel(r, canApprove)} initialSelectedId={r.id} initialLines={{ pw: [] }} initialCards={[]} {...extra} />
    );

  it("shows 'Reject as duplicate', 'Return for info' and 'Reject' to finance staff (incl. finance_admin) without admin/leader props", () => {
    const html = render(dup);
    expect(html).toContain("Possible duplicate");
    expect(html).toContain("Reject as duplicate");
    expect(html).toContain("Return for info");
    expect(html).toContain(">Reject<");
    expect(html).not.toContain("/decision");
  });

  it("hides return/reject on the viewer's own receipt", () => {
    const html = render(dup, {}, "u2");
    expect(html).not.toContain("Reject as duplicate");
    expect(html).not.toContain("Return for info");
    expect(html).toContain("You submitted this receipt");
  });

  it("hides return/reject when the viewer is not finance staff", () => {
    const html = render(dup, {}, "finance-admin-1", false);
    expect(html).not.toContain("Return for info");
    expect(html).not.toContain("Reject as duplicate");
  });

  it("hides return/reject for receipts that are not submitted", () => {
    const html = render(mk({ id: "a1", submittedBy: "u2", status: "approved" }));
    expect(html).not.toContain("Return for info");
    expect(html).not.toContain(">Reject<");
  });

  it("replaces the filename-only placeholder with the inline receipt preview", () => {
    const html = render(dup);
    expect(html).toContain("Loading receipt");
    expect(html).not.toContain("Stored privately");
  });

  it("renders the Return for info form with a required note input", () => {
    const html = renderToStaticMarkup(<FinanceReturnActions receiptId="f2" onDone={() => {}} initialMode="needs_info" />);
    expect(html).toContain("What does the submitter need to fix? (required)");
    expect(html).toContain('placeholder="Please upload a clearer photo or confirm the amount"');
    expect(html).toContain("Confirm return");
    expect(html).toContain("Cancel");
    expect(html).toContain("min-h-[44px]");
  });

  it("renders the Reject form with a required reason input", () => {
    const html = renderToStaticMarkup(<FinanceReturnActions receiptId="f2" onDone={() => {}} initialMode="reject" />);
    expect(html).toContain("Reason for rejecting (required)");
    expect(html).toContain("Confirm reject");
    expect(html).not.toContain('value="Duplicate receipt"');
  });

  it("prefills 'Duplicate receipt' when rejecting from the duplicate banner", () => {
    const actions = renderToStaticMarkup(<FinanceReturnActions receiptId="f2" onDone={() => {}} duplicate initialMode="reject_duplicate" />);
    expect(actions).toContain('value="Duplicate receipt"');
    expect(actions).toContain("Confirm reject");
    const panel = render(dup, { returnInitialMode: "reject_duplicate" });
    expect(panel).toContain('value="Duplicate receipt"');
    expect(panel).toContain("Return for info");
  });
});

describe("Inline receipt file preview", () => {
  const noop = async () => ({ ok: false as const, status: 0, message: "" });
  const file = (over: Partial<ReceiptFileUrlResponse> = {}): ReceiptFileUrlResponse => ({
    url: "https://signed.example/r.jpg?token=t",
    mimeType: "image/jpeg",
    fileName: "woolworths.jpg",
    expiresInSeconds: 60,
    ...over,
  });

  it("renders an inline image with zoom and an open-in-new-tab link", () => {
    const html = renderToStaticMarkup(<ReceiptFilePreview fetchFile={noop} initialState={{ kind: "ready", file: file() }} />);
    expect(html).toContain("<img");
    expect(html).toContain('src="https://signed.example/r.jpg?token=t"');
    expect(html).toContain("Zoom in");
    expect(html).toContain("Open in new tab");
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain("overflow-x-hidden");
  });

  it("renders an embedded PDF viewer with an Open PDF link", () => {
    const html = renderToStaticMarkup(
      <ReceiptFilePreview fetchFile={noop} initialState={{ kind: "ready", file: file({ mimeType: "application/pdf", fileName: "scan.pdf", url: "https://signed.example/scan.pdf" }) }} />
    );
    expect(html).toContain("<iframe");
    expect(html).toContain("Open PDF");
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain("<img");
  });

  it("shows a calm expired state with Refresh preview", () => {
    const html = renderToStaticMarkup(
      <ReceiptFilePreview fetchFile={noop} initialState={{ kind: "error", message: "This preview link has expired. Refresh it to see the receipt again.", retryLabel: "Refresh preview" }} />
    );
    expect(html).toContain("This preview link has expired");
    expect(html).toContain("Refresh preview");
    expect(html).toContain("min-h-[44px]");
  });

  it("shows a Try again state after a fetch error", () => {
    const html = renderToStaticMarkup(
      <ReceiptFilePreview fetchFile={noop} initialState={{ kind: "error", message: "Couldn't reach the Hub right now. Check your connection and try again.", retryLabel: "Try again" }} />
    );
    expect(html).toContain("Try again");
  });

  it("shows the no-file state without a retry when nothing is attached", () => {
    const html = renderToStaticMarkup(<ReceiptFilePreview fetchFile={noop} hasFile={false} autoLoad />);
    expect(html).toContain("No receipt file is attached to this receipt.");
    expect(html).not.toContain("Try again");
  });

  it("offers a View receipt button when not auto-loading", () => {
    const html = renderToStaticMarkup(<ReceiptFilePreview fetchFile={noop} />);
    expect(html).toContain("View receipt");
  });
});

describe("Department receipts View receipt", () => {
  it("adds a View receipt toggle on Needs info rows next to Complete details", () => {
    const html = renderToStaticMarkup(
      <BaseReceiptsPanel slug="pw" departmentName="PW" viewerId="u1" canEditBudget={false} initialLines={[]} initialCards={[]} initialReceipts={[receipt({ id: "n", status: "needs_info", merchant: "Unknown vendor", amountCents: 1 })]} />
    );
    expect(html).toContain("Complete details");
    expect(html).toContain("View receipt");
    expect(html).not.toContain("Hide receipt");
  });

  it("expands the inline preview on a Needs info row", () => {
    const html = renderToStaticMarkup(
      <BaseReceiptsPanel slug="pw" departmentName="PW" viewerId="u1" canEditBudget={false} initialLines={[]} initialCards={[]} initialPreviewOpenIds={["n"]} initialReceipts={[receipt({ id: "n", status: "needs_info" })]} />
    );
    expect(html).toContain("Hide receipt");
    expect(html).toContain("Loading receipt");
    expect(html).toContain("Complete details");
  });

  it("adds a View receipt toggle on submitted list rows", () => {
    const html = renderToStaticMarkup(
      <BaseReceiptsPanel slug="pw" departmentName="PW" viewerId="u1" canEditBudget={false} initialLines={[]} initialCards={[]} initialReceipts={[receipt({ id: "s", status: "submitted" })]} />
    );
    expect(html).toContain("View receipt");
  });

  it("shows the no-file state in an expanded preview when nothing is attached", () => {
    const html = renderToStaticMarkup(<DepartmentReceiptPreviewToggle slug="pw" receiptId="n" hasFile={false} defaultOpen />);
    expect(html).toContain("No receipt file is attached to this receipt.");
  });
});

describe("Xero audit declutter (coding panel)", () => {
  const fr = (over: Partial<FinanceReceiptDto>): FinanceReceiptDto => ({
    ...receipt({}),
    departmentSlug: "pw",
    departmentName: "Prayer & Worship",
    reimbursementOwedToName: null,
    flagged: false,
    budgetImpact: null,
    ...over,
  });
  const t = (id: string, categoryName: string, optionName: string) => ({ id, trackingCategoryId: "tc-" + categoryName, categoryName, optionId: "o-" + id, optionName, departmentId: null });
  const accounts: XeroAccountsResponse = {
    region: "za",
    accounts: [{ code: "3010-020", accountId: "a", name: "Student Support - Entertainment / Hospitality", type: "EXPENSE", status: "ACTIVE", taxType: "NONE", description: null }],
    trackingOptions: [
      t("m1", "Ministries", "Worship & Prayer"),
      t("s1", "Schools", "SBS 2026"),
      t("m2", "Ministries", "Missio - Potch"),
      t("s2", "Schools", "FFBX 26"),
      t("x1", "", "Legacy option"),
    ],
    lastSyncedAt: null,
    canSync: true,
  };
  const funnelFor = (r: FinanceReceiptDto): FunnelResponse => ({
    stage: "submitted",
    counts: {},
    receipts: [r],
    page: { limit: 100, offset: 0, total: 1 },
    truncated: false,
    canApprove: true,
  });
  const render = (r: FinanceReceiptDto, extra: Record<string, unknown> = {}) =>
    renderToStaticMarkup(
      <FinanceControlCenter viewerId="finance-1" initialFunnel={funnelFor(r)} initialSelectedId={r.id} initialLines={{ pw: [] }} initialCards={cards} initialAccounts={accounts} {...extra} />
    );
  const base = fr({ id: "c1", submittedBy: "u2" });

  it("hides split controls by default behind 'Split this receipt'", () => {
    const html = render(base);
    expect(html).toContain("Split this receipt");
    expect(html).toContain('aria-controls="cd-split-panel"');
    expect(html).not.toContain('id="cd-split-panel"');
    expect(html).not.toContain("Split across lines");
    expect(html).not.toContain("split-badge");
  });

  it("expands the split controls when 'Split this receipt' is opened", () => {
    const html = render(base, { codingInitialSplitOpen: true });
    expect(html).toContain('id="cd-split-panel"');
    expect(html).toContain("Hide split");
    expect(html).toContain("Split across lines");
  });

  it("shows saved splits with a 'Split across N lines' badge and keeps them open", () => {
    const split = (i: number) => ({ id: "sp" + i, receiptId: "c2", departmentId: "d1", budgetLineId: null, description: null, amountCents: 10000, xeroAccountCode: null, xeroTrackingOption: null, sortOrder: i });
    const html = render(fr({ id: "c2", submittedBy: "u2", splits: [split(0), split(1), split(2)] } as Partial<FinanceReceiptDto>));
    expect(html).toContain("Split across 3 lines");
    expect(html).toContain('id="cd-split-panel"');
  });

  it("tucks Tax Type and Reference inside 'More options', collapsed by default, with Tax Type defaulting to NONE", () => {
    const html = render(base);
    expect(html).toContain("More options");
    expect(html).toContain("· Tax NONE");
    expect(html).toContain('aria-controls="cd-more-panel"');
    expect(html).not.toContain('id="cd-more-panel"');
    expect(html).not.toContain('id="cd-tax"');
    expect(html).toContain("Xero account");
    expect(html).toContain("Xero tracking option");
    expect(html).toContain("Budget line");
  });

  it("shows Tax Type (NONE / INPUT3) and Reference when 'More options' is expanded", () => {
    const html = render(fr({ id: "c1", submittedBy: "u2", notes: "Team lunch receipt" }), { codingInitialMoreOpen: true });
    expect(html).toContain('id="cd-more-panel"');
    expect(html).toContain('id="cd-tax"');
    expect(html).toMatch(/<option value="NONE" selected=""/);
    expect(html).toContain("INPUT3");
    expect(html).toContain("Reference / note");
    expect(html).toContain("Team lunch receipt");
  });

  it("keeps an existing non-NONE tax type", () => {
    const html = render(fr({ id: "c1", submittedBy: "u2", xeroTaxType: "INPUT3" }));
    expect(html).toContain("· Tax INPUT3");
  });

  it("does not render 'Remember this rule' in the main coding panel", () => {
    expect(render(base)).not.toContain("Remember this rule");
    expect(render(base, { codingInitialMoreOpen: true, codingInitialSplitOpen: true })).not.toContain("Remember this rule");
  });

  it("groups tracking options into Schools, Ministries and Other", () => {
    const html = render(base);
    expect(html).toContain('<optgroup label="Schools">');
    expect(html).toContain('<optgroup label="Ministries">');
    expect(html).toContain('<optgroup label="Other">');
    expect(html.indexOf('<optgroup label="Schools">')).toBeLessThan(html.indexOf('<optgroup label="Ministries">'));
    expect(html.indexOf('<optgroup label="Ministries">')).toBeLessThan(html.indexOf('<optgroup label="Other">'));
    const start = html.indexOf('<optgroup label="Schools">');
    const schools = html.slice(start, html.indexOf("</optgroup>", start));
    expect(schools).toContain("FFBX 26");
    expect(schools).toContain("SBS 2026");
    expect(schools).not.toContain("Missio - Potch");
  });

  it("groups tracking options helper handles missing categories gracefully", () => {
    expect(groupTrackingOptions(null)).toEqual([]);
    expect(groupTrackingOptions([t("a", "ministries", "Media")]).map((g) => g.label)).toEqual(["Ministries"]);
  });

  it("explains card-receipt bank-feed reconciliation near batch approve", () => {
    const html = renderToStaticMarkup(<FinanceControlCenter viewerId="finance-1" initialFunnel={funnelFor(base)} />);
    expect(html).toContain("stay coded in the Hub for bank-feed reconciliation");
    expect(html).toContain("avoids duplicate entries in Xero");
  });

  it("explains card-receipt reconciliation in the coding panel when paid with a Base bank card", () => {
    const html = render(fr({ id: "c1", submittedBy: "u2", paymentMethod: "base_card" }));
    expect(html).toContain("coding-card-reconciliation-note");
    expect(html).toContain("stay coded in the Hub for bank-feed reconciliation");
    expect(render(fr({ id: "c1", submittedBy: "u2", paymentMethod: "cash" }))).not.toContain("coding-card-reconciliation-note");
  });
});

describe("Xero audit declutter (department receipts)", () => {
  it("shows the card reconciliation note on card receipts in the list", () => {
    const html = renderToStaticMarkup(
      <BaseReceiptsPanel slug="pw" departmentName="PW" viewerId="u1" canEditBudget={false} initialLines={[]} initialCards={cards} initialReceipts={[receipt({ id: "s", status: "approved", paymentMethod: "base_card" })]} />
    );
    expect(html).toContain("stay coded in the Hub for bank-feed reconciliation");
    expect(html).toContain("avoids duplicate entries in Xero");
  });

  it("shows the card reconciliation note when Base bank card is selected on upload", () => {
    const upload: UploadResponse = {
      storagePath: "d1/u1/woolworths.jpg",
      fileSha256: "abc",
      contentType: "image/jpeg",
      sizeBytes: 1000,
      potentialDuplicateOfId: null,
      potentialDuplicateReason: null,
      ocr: { vendor: "Woolworths", date: "2026-12-20", totalCents: 45000, taxCents: 0, currency: "ZAR", lineItems: [], purchaseKind: "Hospitality", confidence: 0.9, isReceipt: true },
      ocrStatus: "done",
      xeroSuggestion: null,
    };
    const withCard = renderToStaticMarkup(
      <BaseReceiptsPanel slug="pw" departmentName="PW" viewerId="u1" canEditBudget={false} initialLines={[]} initialCards={cards} initialReceipts={[]} initialUpload={upload} initialPaymentMethod="base_card" />
    );
    expect(withCard).toContain("Which card?");
    expect(withCard).toContain("stay coded in the Hub for bank-feed reconciliation");
    const noCard = renderToStaticMarkup(
      <BaseReceiptsPanel slug="pw" departmentName="PW" viewerId="u1" canEditBudget={false} initialLines={[]} initialCards={cards} initialReceipts={[]} initialUpload={upload} />
    );
    expect(noCard).not.toContain("stay coded in the Hub for bank-feed reconciliation");
  });
});

