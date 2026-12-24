import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/services/slack-bot", () => ({ resolveHubUserBySlackId: async () => "member-1" }));
vi.mock("@/lib/slack/client", () => ({ updateMessage: vi.fn(async () => ({})), postMessage: vi.fn(async () => ({})) }));
vi.mock("@/lib/departments/receipt-xero-mapping-data", () => ({ suggestXeroMapping: async () => ({ mapping: null, error: null }), mappingToDto: (x: unknown) => x }));
vi.mock("@/lib/finance/receipts-access", () => ({ hubUserIsFinanceStaff: async () => false }));

import {
  ACTION_AMOUNT,
  ACTION_PAYMENT,
  ACTION_SUBMIT,
  ACTION_VENDOR,
  buildReceiptForm,
  handleReceiptsInteraction,
  parseRandToCents,
} from "./base-receipts";
import type { Db, ReceiptRow545 } from "@/lib/departments/receipts-545";

const RID = "33333333-3333-4333-8333-333333333333";
type Upd = { table: string; patch: Record<string, unknown> };

function fakeAdmin(row: Record<string, unknown>, updates: Upd[]): Db {
  return {
    from(table: string) {
      const chain: Record<string, unknown> = {};
      const self = () => chain;
      for (const m of ["select", "eq", "neq", "in", "is", "or", "order", "limit", "ilike", "gte", "lte"]) chain[m] = self;
      chain.maybeSingle = async () => ({ data: table === "department_receipts" ? row : table === "staff_ministries" ? { id: "dept-1", slug: "prayer-worship", name: "P&W" } : null, error: null });
      chain.then = (resolve: (v: unknown) => void) => resolve({ data: table === "department_receipts" ? [row] : [], error: null });
      chain.update = (patch: Record<string, unknown>) => {
        updates.push({ table, patch });
        if (table === "department_receipts") Object.assign(row, patch);
        return chain;
      };
      chain.insert = (r: unknown) => {
        updates.push({ table, patch: r as Record<string, unknown> });
        return chain;
      };
      return chain;
    },
  } as unknown as Db;
}

const placeholder = (extra: Record<string, unknown> = {}) => ({
  id: RID, department_id: "dept-1", submitted_by: "member-1", amount_cents: 1, currency: "ZAR", merchant: "Unknown vendor", receipt_date: "2026-12-24",
  storage_path: "slack/dept-1/x.jpg", status: "needs_info", payment_method: "base_card", ocr_status: "skipped", ocr_extracted_json: null,
  xero_mapping_source: "unmapped", is_duplicate_dismissed: false, file_sha256: null, potential_duplicate_of_id: null, slack_channel_id: "C08EPVA4T0A",
  purchase_kind: null, budget_line_id: null, ...extra,
});

function submitPayload(state: Record<string, Record<string, unknown>>) {
  return {
    type: "block_actions",
    user: { id: "U1" },
    response_url: "https://hooks.slack.test/r",
    channel: { id: "C08EPVA4T0A" },
    message: { ts: "1.2" },
    actions: [{ action_id: ACTION_SUBMIT, value: RID }],
    state: {
      values: {
        pay: { [ACTION_PAYMENT]: { selected_option: { value: `${RID}|cash` } } },
        ...state,
      },
    },
  } as never;
}

let sent: string[] = [];
beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (_u: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body).text);
    return new Response("ok");
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("Slack #receipts submit guard (PR #910 M1)", () => {
  it("refuses Submit to Finance while the receipt still has OCR placeholders", async () => {
    const updates: Upd[] = [];
    await handleReceiptsInteraction(fakeAdmin(placeholder(), updates), submitPayload({}));
    expect(updates.filter((u) => u.table === "department_receipts")).toHaveLength(0);
    expect(sent.join(" ")).toContain("still needs");
  });

  it("refuses when only the amount placeholder was left unconfirmed", async () => {
    const updates: Upd[] = [];
    await handleReceiptsInteraction(fakeAdmin(placeholder({ merchant: "Engen" }), updates), submitPayload({}));
    expect(updates.filter((u) => u.table === "department_receipts")).toHaveLength(0);
  });

  it("submits once the vendor and amount are typed in the thread", async () => {
    const updates: Upd[] = [];
    await handleReceiptsInteraction(
      fakeAdmin(placeholder(), updates),
      submitPayload({ v: { [ACTION_VENDOR]: { value: "Checkers" } }, a: { [ACTION_AMOUNT]: { value: "R 245,90" } } })
    );
    const upd = updates.find((u) => u.table === "department_receipts")!.patch;
    expect(upd).toMatchObject({ merchant: "Checkers", amount_cents: 24590, status: "submitted" });
  });

  it("accepts a real R0.01 receipt when the poster types 0.01", async () => {
    const updates: Upd[] = [];
    await handleReceiptsInteraction(fakeAdmin(placeholder({ merchant: "Engen" }), updates), submitPayload({ a: { [ACTION_AMOUNT]: { value: "0.01" } } }));
    const upd = updates.find((u) => u.table === "department_receipts")!.patch;
    expect(upd).toMatchObject({ amount_cents: 1, status: "submitted" });
  });

  it("rejects an unreadable amount", async () => {
    const updates: Upd[] = [];
    await handleReceiptsInteraction(fakeAdmin(placeholder(), updates), submitPayload({ v: { [ACTION_VENDOR]: { value: "X" } }, a: { [ACTION_AMOUNT]: { value: "lots" } } }));
    expect(updates.filter((u) => u.table === "department_receipts")).toHaveLength(0);
    expect(sent.join(" ")).toContain("amount in rand");
  });

  it("shows vendor, amount and date inputs in the thread form", async () => {
    const blocks = (await buildReceiptForm(fakeAdmin(placeholder(), []), placeholder() as unknown as ReceiptRow545, { departmentKnown: true, departments: [], memberships: [] })) as Array<{ element?: { action_id?: string } }>;
    const ids = blocks.map((b) => b.element?.action_id);
    expect(ids).toEqual(expect.arrayContaining([ACTION_VENDOR, ACTION_AMOUNT]));
    expect(JSON.stringify(blocks)).toContain("receipts_date");
  });

  it("parses rand amounts", () => {
    expect(parseRandToCents("125.50")).toBe(12550);
    expect(parseRandToCents("R 1 250,00")).toBe(125000);
    expect(parseRandToCents("1,250.00")).toBe(125000);
    expect(parseRandToCents("0")).toBeNull();
    expect(parseRandToCents("abc")).toBeNull();
  });
});
