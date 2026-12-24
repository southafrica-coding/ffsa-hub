import { describe, expect, it } from "vitest";
import { accountCacheRows, trackingCacheRows } from "./xero-cache-sync";
import { buildXeroDraftPayload } from "./xero-receipt-drafts";
import { isReceiptsAction, isReceiptsChannelEvent } from "@/lib/slack/base-receipts";

describe("Xero cache rows", () => {
  it("keys accounts by code, skips accounts without a code, lowercases status", () => {
    const rows = accountCacheRows([
      { Code: "400", AccountID: "a1", Name: "Fuel", Type: "EXPENSE", Status: "ACTIVE", TaxType: "INPUT2" },
      { AccountID: "a2", Name: "Bank", Type: "BANK" },
      { Code: " 400 ", Name: "Fuel dup" },
    ], "t");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ code: "400", name: "Fuel dup" });
  });
  it("flattens tracking options and never carries department_id", () => {
    const rows = trackingCacheRows([{ TrackingCategoryID: "c1", Name: "Department", Options: [{ TrackingOptionID: "o1", Name: "Media" }, { Name: "no id" }] }], "t");
    expect(rows).toEqual([{ tracking_category_id: "c1", category_name: "Department", option_id: "o1", option_name: "Media", synced_at: "t" }]);
    expect(Object.keys(rows[0])).not.toContain("department_id");
  });
});

describe("Xero draft payloads", () => {
  const lines = [{ description: "Fuel", amountCents: 12345, accountCode: "400", trackingCategory: "Department", trackingOption: "Media" }];
  it("builds a draft ACCPAY bill", () => {
    const p = buildXeroDraftPayload({ kind: "bill", contactName: "Ana D", date: "2026-12-20", reference: "HUB-1", lines });
    expect(p.endpoint).toBe("Invoices");
    const inv = (p.body as { Invoices: Array<Record<string, unknown>> }).Invoices[0];
    expect(inv).toMatchObject({ Type: "ACCPAY", Status: "DRAFT" });
    expect((inv.LineItems as Array<Record<string, unknown>>)[0]).toMatchObject({ UnitAmount: 123.45, AccountCode: "400", Tracking: [{ Name: "Department", Option: "Media" }] });
  });
  it("builds Spend Money against the card's bank account", () => {
    const p = buildXeroDraftPayload({ kind: "spend_money", contactName: "Engen", date: "2026-12-20", reference: "HUB-2", bankAccountCode: "090", lines });
    const bt = (p.body as { BankTransactions: Array<Record<string, unknown>> }).BankTransactions[0];
    expect(p.endpoint).toBe("BankTransactions");
    expect(bt).toMatchObject({ Type: "SPEND", Status: "DRAFT", BankAccount: { Code: "090" } });
  });
});

describe("#receipts Slack event filter", () => {
  it("matches file messages and file_shared only in the receipts channel", () => {
    expect(isReceiptsChannelEvent({ type: "message", subtype: "file_share", channel: "C08EPVA4T0A", files: [{ id: "F1" }] })).toBe(true);
    expect(isReceiptsChannelEvent({ type: "file_shared", channel_id: "C08EPVA4T0A", file_id: "F1" })).toBe(true);
    expect(isReceiptsChannelEvent({ type: "message", channel: "C0OTHER", files: [{ id: "F1" }] })).toBe(false);
    expect(isReceiptsChannelEvent({ type: "message", channel: "C08EPVA4T0A" })).toBe(false);
    expect(isReceiptsChannelEvent({ type: "message", subtype: "file_share", channel: "C08EPVA4T0A", files: [{ id: "F1" }], bot_id: "B1" })).toBe(false);
    expect(isReceiptsChannelEvent({ type: "message", subtype: "message_changed", channel: "C08EPVA4T0A", files: [{ id: "F1" }] })).toBe(false);
  });
  it("honours SLACK_RECEIPTS_CHANNEL_ID override and receipts_ action prefix", () => {
    expect(isReceiptsChannelEvent({ type: "file_shared", channel_id: "CTEST" }, { SLACK_RECEIPTS_CHANNEL_ID: "CTEST" })).toBe(true);
    expect(isReceiptsAction("receipts_submit")).toBe(true);
    expect(isReceiptsAction("pm_leave_approve")).toBe(false);
  });
});
