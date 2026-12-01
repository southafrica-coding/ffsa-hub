import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { pdfLinksForOrder, readLinksForOrder } from "../fulfil";
import type { StoreEntitlement, StoreOrderItem } from "../types";

const item = (over: Partial<StoreOrderItem> = {}): StoreOrderItem => ({
  id: "item-1",
  order_id: "order-1",
  product_id: "00000000-0000-4000-8000-000000000003",
  variant_id: null,
  title: "Example Print + Digital",
  variant_label: null,
  quantity: 1,
  unit_price_cents: 35000,
  purpose: "self",
  gift_recipient_email: null,
  gift_message: null,
  ...over,
});

const ent = (over: Partial<StoreEntitlement> = {}): StoreEntitlement => ({
  id: "ent-1",
  product_id: "00000000-0000-4000-8000-000000000003",
  email: "buyer@example.org",
  user_id: "buyer-1",
  source: "purchase",
  order_item_id: "item-1",
  code_id: null,
  includes_pdf: true,
  pdf_downloads_used: 0,
  starts_at: "2026-01-01T00:00:00Z",
  expires_at: null,
  revoked_at: null,
  created_at: "2026-01-01T00:00:00Z",
  ...over,
});

describe("pdfLinksForOrder", () => {
  it("returns one signed /store/pdf link for a self Print + Digital item", () => {
    const links = pdfLinksForOrder([item()], [ent()], "Buyer@Example.org", "https://hub.test");
    expect(links).toHaveLength(1);
    expect(links[0].title).toBe("Example Print + Digital");
    expect(links[0].url).toMatch(/^https:\/\/hub\.test\/store\/pdf\?p=00000000-0000-4000-8000-000000000003&v=buyer%40example\.org&e=\d+&s=/);
  });

  it("skips gifts, merch, and revoked entitlements", () => {
    const gift = item({ id: "item-g", purpose: "gift", title: "Gifted book" });
    const merch = item({ id: "item-m", product_id: "tee", title: "Tee" });
    const links = pdfLinksForOrder(
      [item(), gift, merch],
      [
        ent(),
        ent({ id: "ent-g", order_item_id: "item-g", includes_pdf: true }),
        ent({ id: "ent-m", order_item_id: "item-m", product_id: "tee", includes_pdf: false }),
        ent({ id: "ent-rev", order_item_id: "item-1", revoked_at: "2026-02-01T00:00:00Z" }),
      ],
      "buyer@example.org",
      "https://hub.test"
    );
    expect(links).toHaveLength(1);
    expect(links[0].title).toBe("Example Print + Digital");
  });
});

describe("readLinksForOrder", () => {
  it("returns a My Library deep link for a self digital item with no PDF", () => {
    const links = readLinksForOrder(
      [item({ title: "Year-End Review 2026" })],
      [ent({ includes_pdf: false })],
      "Buyer@Example.org",
      "https://hub.test"
    );
    expect(links).toEqual([
      {
        title: "Year-End Review 2026",
        url: "https://hub.test/store/library/00000000-0000-4000-8000-000000000003",
      },
    ]);
  });

  it("includes a library link for Print + Digital as well as digital, and skips gifts and merch without an entitlement", () => {
    const gift = item({ id: "item-g", purpose: "gift", title: "Gifted book" });
    const merch = item({ id: "item-m", product_id: "tee", title: "Tee" });
    const links = readLinksForOrder(
      [item(), gift, merch, item({ id: "item-d", product_id: "digital-1", title: "Year-End Review 2026" })],
      [
        ent(),
        ent({ id: "ent-g", order_item_id: "item-g", includes_pdf: false }),
        ent({ id: "ent-d", order_item_id: "item-d", product_id: "digital-1", includes_pdf: false }),
      ],
      "buyer@example.org",
      "https://hub.test"
    );
    expect(links).toEqual([
      { title: "Example Print + Digital", url: "https://hub.test/store/library/00000000-0000-4000-8000-000000000003" },
      { title: "Year-End Review 2026", url: "https://hub.test/store/library/digital-1" },
    ]);
  });
});
