import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import DepartmentReceiptsPanel from "./department-receipts-panel";
import type { DepartmentReceiptDto } from "@/lib/prayer-worship/wave4-types";

const RECEIPTS: DepartmentReceiptDto[] = [
  {
    id: "rec-own",
    departmentId: "dept-1",
    submittedBy: "leader-1",
    submittedByName: "Naledi Khumalo",
    amountCents: 24550,
    merchant: "Builders Warehouse",
    receiptDate: "2026-12-20",
    storagePath: "receipts/worship/builders-dec20.jpg",
    category: "Equipment",
    status: "submitted",
    xeroRef: null,
    xeroSyncedAt: null,
    reviewedBy: null,
    reviewedByName: null,
    reviewedAt: null,
    decisionNote: null,
    createdAt: "2026-12-20T10:00:00Z",
  },
  {
    id: "rec-other",
    departmentId: "dept-1",
    submittedBy: "member-2",
    submittedByName: "Sipho Dube",
    amountCents: 18900,
    merchant: "Woolworths",
    receiptDate: "2026-12-21",
    storagePath: "receipts/worship/woolies-dec21.jpg",
    category: "Hospitality",
    status: "submitted",
    xeroRef: null,
    xeroSyncedAt: null,
    reviewedBy: null,
    reviewedByName: null,
    reviewedAt: null,
    decisionNote: null,
    createdAt: "2026-12-21T11:00:00Z",
  },
  {
    id: "rec-synced",
    departmentId: "dept-1",
    submittedBy: "member-2",
    submittedByName: "Sipho Dube",
    amountCents: 52000,
    merchant: "Takealot",
    receiptDate: "2026-12-15",
    storagePath: "receipts/worship/takealot-cables.pdf",
    category: "Production",
    status: "synced_xero",
    xeroRef: "XERO-2026-44",
    xeroSyncedAt: "2026-12-16T09:30:00Z",
    reviewedBy: "leader-1",
    reviewedByName: "Naledi Khumalo",
    reviewedAt: "2026-12-16T09:29:00Z",
    decisionNote: "Approved for stage cables",
    createdAt: "2026-12-15T14:00:00Z",
  },
];

describe("DepartmentReceiptsPanel", () => {
  it("blocks submitter from approving their own receipt while allowing review of other receipts when canEditBudget is true", () => {
    const html = renderToStaticMarkup(
      <DepartmentReceiptsPanel
        slug="prayer-worship"
        departmentName="Prayer & Worship"
        viewerId="leader-1"
        canEditBudget={true}
        initialCanReview={true}
        initialReceipts={RECEIPTS}
      />
    );
    expect(html).toContain("You submitted this receipt, so another budget leader needs to review and approve it.");
    expect(html).toContain("Approve receipt");
    expect(html).toContain("Approved for stage cables");
    expect(html).toContain("XERO-2026-44");
    expect(html).toContain("0/64");
  });

  it("hides review controls when canEditBudget is false even if API returned canReview", () => {
    const html = renderToStaticMarkup(
      <DepartmentReceiptsPanel
        slug="prayer-worship"
        departmentName="Prayer & Worship"
        viewerId="viewer-readonly"
        canEditBudget={false}
        initialCanReview={true}
        initialReceipts={RECEIPTS}
      />
    );
    expect(html).not.toContain("Approve receipt");
    expect(html).not.toContain("Create draft bill in Xero");
  });

  it("renders calm 503 pre-migration fallback", () => {
    const html = renderToStaticMarkup(
      <DepartmentReceiptsPanel
        slug="prayer-worship"
        departmentName="Prayer & Worship"
        viewerId="leader-1"
        canEditBudget={true}
        initialPreMigration={true}
      />
    );
    expect(html).toContain("Department receipts aren&#x27;t set up yet");
  });
  it("M2: renders exact summary tile counts from #903's byStatus response shape", () => {
    const html = renderToStaticMarkup(
      <DepartmentReceiptsPanel
        slug="prayer-worship"
        departmentName="Prayer & Worship"
        viewerId="leader-1"
        canEditBudget={true}
        initialCanReview={true}
        initialReceipts={RECEIPTS}
        initialSummary={
          { totalCount: 3, totalAmountCents: 95450, byStatus: { submitted: 2, approved: 0, synced_xero: 1, rejected: 0 } } as never
        }
      />
    );
    expect(html).not.toContain("NaN");
    const tile = (label: string) => {
      const i = html.indexOf(label);
      const m = html.slice(i).match(/<\/p><p[^>]*>([^<]*)<\/p>/);
      return m?.[1] ?? "";
    };
    expect(tile("Total submitted")).toContain("954");
    expect(tile("Needs review")).toBe("2");
    expect(tile("Approved / Xero")).toBe("1");
    expect(tile("Rejected")).toBe("0");
  });

  it("S4/S5: Xero draft checkbox is off by default and review note is capped at 500 chars with a counter", () => {
    const html = renderToStaticMarkup(
      <DepartmentReceiptsPanel
        slug="prayer-worship"
        departmentName="Prayer & Worship"
        viewerId="leader-1"
        canEditBudget={true}
        initialCanReview={true}
        initialReceipts={RECEIPTS}
      />
    );
    const cb = html.match(/<input[^>]*type="checkbox"[^>]*>/)?.[0] ?? "";
    expect(cb).not.toBe("");
    expect(cb).not.toContain("checked");
    expect(html).toContain('maxLength="500"');
    expect(html).toContain("0/500");
  });
});
