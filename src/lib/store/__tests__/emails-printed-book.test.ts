import { describe, expect, it, vi } from "vitest";
import { fulfilmentEmail, orderConfirmationEmail } from "../emails";
import { orderHasPrintedBook, printedBookProductIds } from "../printed-order";
import type { StoreOrder, StoreOrderItem } from "../types";

vi.mock("server-only", () => ({}));

const LINE = "Shipping and collection open on 15 February 2027.";
const links = { library: "https://hub.test/l", orders: "https://hub.test/o" };
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");

const base = {
  id: "o1", reference: "ST-PRINT1", buyer_email: "thandi@example.org", buyer_name: "Thandi Example", buyer_phone: "+27821234567", buyer_user_id: null,
  status: "paid", payment_method: "payfast", subtotal_cents: 32000, delivery_cents: 0, discount_cents: 0, coupon_id: null, total_cents: 32000,
  fulfilment_method: "collect", delivery_address: null, provider_payment_id: null, eft_proof_path: null, paid_at: "2026-12-11T10:00:00Z", created_at: "2026-12-11T09:55:00Z",
} as unknown as StoreOrder;
const shipped = {
  ...base, fulfilment_method: "delivery", delivery_cents: 6000, total_cents: 38000,
  delivery_address: { line1: "1 Test St", line2: null, suburb: "Die Bult", city: "Potchefstroom", province: "North West", postal_code: "2531", country: "ZA" },
} as unknown as StoreOrder;
const line = (over: Partial<StoreOrderItem> = {}) => ({ id: "i", order_id: "o1", product_id: "p-print", variant_id: null, title: "Year-End Review 2026 (Printed)", variant_label: null, quantity: 1, unit_price_cents: 32000, purpose: "self", gift_recipient_email: null, gift_message: null, ...over }) as StoreOrderItem;
const cap = line({ id: "c", product_id: "p-cap", title: "FFSA Cap" });

describe("confirmation email: the printed Year-End Review", () => {
  it("collection: says when it opens and collects from our offices at the base in Potchefstroom", () => {
    const t = text(orderConfirmationEmail(base, [line()], links, { printedBook: true }).html);
    expect(t).toContain(LINE);
    expect(t).toContain("collect from our offices at the base in Potchefstroom");
    expect(t).not.toMatch(/reception|Collect at base/);
  });

  it("shipping: says when it opens, then where it is going", () => {
    const t = text(orderConfirmationEmail(shipped, [line()], links, { printedBook: true }).html);
    expect(t).toContain(LINE);
    expect(t).toContain("1 Test St");
    expect(t.indexOf(LINE)).toBeLessThan(t.indexOf("on its way"));
  });

  it("says it once", () => {
    const t = text(orderConfirmationEmail(base, [line()], links, { printedBook: true }).html);
    expect(t.split("15 February 2027")).toHaveLength(2);
  });

  it("orders without the printed book are unchanged (no new line, old wording)", () => {
    for (const order of [base, shipped]) {
      const without = orderConfirmationEmail(order, [cap], links).html;
      const explicitFalse = orderConfirmationEmail(order, [cap], links, { printedBook: false }).html;
      expect(explicitFalse).toBe(without);
      expect(text(without)).not.toContain("15 February 2027");
      expect(text(without)).not.toContain("our offices");
    }
    expect(text(orderConfirmationEmail(base, [cap], links).html)).toContain("Collect it from reception at the base in Potchefstroom.");
  });
});

describe("fulfilment email: the printed Year-End Review", () => {
  it("preorder: says when shipping and collection open", () => {
    const m = fulfilmentEmail({ reference: "ST-PRINT1" }, "preorder", null, "https://hub.test/o", { printedBook: true });
    expect(text(m.html)).toContain(`Your preorder is in. ${LINE} We'll email you when it's ready.`);
  });

  it("ready to collect: our offices at the base in Potchefstroom", () => {
    const m = fulfilmentEmail({ reference: "ST-PRINT1" }, "ready_to_collect", null, "https://hub.test/o", { printedBook: true });
    expect(text(m.html)).toContain("Pick it up from our offices at the base in Potchefstroom.");
    expect(text(m.html)).not.toContain("reception");
  });

  it("other orders get exactly the old emails", () => {
    for (const status of ["preorder", "to_pack", "ready_to_collect", "shipped", "collected", "delivered"] as const) {
      const plain = fulfilmentEmail({ reference: "ST-1" }, status, null, "https://hub.test/o").html;
      expect(fulfilmentEmail({ reference: "ST-1" }, status, null, "https://hub.test/o", { printedBook: false }).html).toBe(plain);
      expect(text(plain)).not.toContain("15 February 2027");
    }
    expect(text(fulfilmentEmail({ reference: "ST-1" }, "preorder", null, "https://hub.test/o").html)).toContain("Your preorder is in. We'll email you when it's ready.");
    expect(text(fulfilmentEmail({ reference: "ST-1" }, "ready_to_collect", null, "https://hub.test/o").html)).toContain("Pick it up from reception at the base in Potchefstroom.");
  });
});

describe("telling whether an order includes the printed book (read-only lookup, no new data)", () => {
  function client(rows: Array<{ id: string; slug: string }>, fail = false) {
    const calls: Array<{ table: string; ins: Array<[string, unknown[]]> }> = [];
    return {
      calls,
      from(table: string) {
        const rec = { table, ins: [] as Array<[string, unknown[]]> };
        calls.push(rec);
        const q = {
          select: () => q,
          in: (c: string, v: unknown[]) => { rec.ins.push([c, v]); return q; },
          then: (res: (v: unknown) => void) => res(fail ? { data: null, error: new Error("boom") } : { data: rows.filter((r) => rec.ins.every(([c, v]) => v.includes((r as Record<string, unknown>)[c]))), error: null }),
        };
        return q;
      },
    };
  }
  const rows = [{ id: "p-print", slug: "yearendreview2026-print" }, { id: "p-cap", slug: "ffsa-cap-brown" }, { id: "p-yer", slug: "yearendreview2026" }];

  it("true for the printed product's id, false for the digital edition and the caps", async () => {
    expect(await orderHasPrintedBook(client(rows), [{ product_id: "p-print" }, { product_id: "p-cap" }])).toBe(true);
    expect(await orderHasPrintedBook(client(rows), [{ product_id: "p-yer" }, { product_id: "p-cap" }])).toBe(false);
    expect([...(await printedBookProductIds(client(rows), ["p-print", "p-print", "p-cap"]))]).toEqual(["p-print"]);
  });

  it("only reads store_products, by id and printed slug", async () => {
    const c = client(rows);
    await orderHasPrintedBook(c, [{ product_id: "p-print" }]);
    expect(c.calls).toHaveLength(1);
    expect(c.calls[0].table).toBe("store_products");
    expect(c.calls[0].ins.map(([k]) => k).sort()).toEqual(["id", "slug"]);
  });

  it("no lookup for an empty order, and a failed lookup is false (never throws)", async () => {
    const c = client(rows);
    expect(await orderHasPrintedBook(c, [])).toBe(false);
    expect(c.calls).toHaveLength(0);
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await orderHasPrintedBook(client(rows, true), [{ product_id: "p-print" }])).toBe(false);
    spy.mockRestore();
  });
});
