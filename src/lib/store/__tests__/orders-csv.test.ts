import { describe, expect, it } from "vitest";
import { csvCell, ORDERS_CSV_HEADER, orderCsvCells, ordersCsv, type ExportRow } from "../orders-csv";

const row: ExportRow = {
  reference: "ST-TEST01",
  created_at: "2026-11-27T10:00:00Z",
  paid_at: "2026-11-27T10:05:00Z",
  status: "paid",
  payment_method: "payfast",
  buyer_name: "Thandi Example",
  buyer_email: "thandi@example.org",
  buyer_phone: "+27 82 000 0000",
  subtotal_cents: 85000,
  delivery_cents: 9500,
  discount_cents: 8500,
  total_cents: 86000,
  fulfilment_method: "delivery",
  delivery_address: { line1: "1 Test St", city: "Potchefstroom", province: "North West", postal_code: "2531" },
  store_order_items: [
    { title: "Year-End Review", variant_label: null, quantity: 1, purpose: "self", unit_price_cents: 35000, store_codes: [] },
    { title: "Tee", variant_label: "M", quantity: 2, purpose: "self", unit_price_cents: 12500 },
    { title: "Year-End Review", variant_label: null, quantity: 1, purpose: "gift", unit_price_cents: 25000, store_codes: [{ code: "AAAA-BBBB-CCCC", kind: "gift" }] },
    { title: "Review pack", variant_label: null, quantity: 2, purpose: "code_pack", unit_price_cents: 0, store_codes: [{ code: "PPPP-QQQQ-RRR2", kind: "pack" }, { code: "PPPP-QQQQ-RRR3", kind: "pack" }] },
  ],
  store_fulfilments: [{ status: "shipped", tracking: "TRK123" }],
  coupon: { code: "YEAREND10" },
};

describe("orders CSV", () => {
  it("keeps the old 12 columns first and appends the new ones", () => {
    expect(ORDERS_CSV_HEADER).toEqual([
      "Reference", "Created", "Status", "Paid by", "Name", "Email", "Total", "Coupon discount", "Items", "Fulfilment", "Fulfilment status", "Address",
      "Phone", "Paid at", "Subtotal", "Delivery fee", "Line amounts", "Gift codes", "Pack codes", "Coupon code", "Tracking",
    ]);
  });

  it("fills every column for a full order", () => {
    const c = orderCsvCells(row);
    expect(c).toHaveLength(ORDERS_CSV_HEADER.length);
    const by = Object.fromEntries(ORDERS_CSV_HEADER.map((h, i) => [h, c[i]]));
    expect(by).toMatchObject({
      Total: "R 860",
      "Coupon discount": "R 85",
      Phone: "+27 82 000 0000",
      "Paid at": "2026-11-27T10:05:00Z",
      Subtotal: "R 850",
      "Delivery fee": "R 95",
      "Line amounts": "Year-End Review: 1 × R 350 = R 350; Tee (M): 2 × R 125 = R 250; Year-End Review: 1 × R 250 = R 250; Review pack: 2 × R 0 = R 0",
      "Gift codes": "AAAA-BBBB-CCCC",
      "Pack codes": "PPPP-QQQQ-RRR2; PPPP-QQQQ-RRR3",
      "Coupon code": "YEAREND10",
      Tracking: "TRK123",
      Address: "1 Test St, Potchefstroom, North West, 2531",
    });
  });

  it("leaves new columns blank for a bare digital order", () => {
    const c = orderCsvCells({ ...row, buyer_phone: null, paid_at: null, store_order_items: [], store_fulfilments: null, coupon: null, delivery_address: null });
    expect(c.slice(12)).toEqual(["", "", "R 850", "R 95", "", "", "", "", ""]);
  });

  it("quotes, doubles quotes and neutralises formulas", () => {
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("=HYPERLINK(\"x\")")).toBe('"\'=HYPERLINK(""x"")"');
    for (const lead of ["+", "-", "@", "\t", "\r"]) expect(csvCell(`${lead}1`)).toBe(`"'${lead}1"`);
    expect(csvCell(null)).toBe('""');
  });

  it("joins rows with CRLF under the header", () => {
    const csv = ordersCsv([row, { ...row, reference: "ST-TEST02", buyer_name: "=cmd|' /C calc'!A0" }]);
    const lines = csv.split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[2]).toContain(`"'=cmd|' /C calc'!A0"`);
    expect(lines[1]).toContain(`"'+27 82 000 0000"`);
  });
});
