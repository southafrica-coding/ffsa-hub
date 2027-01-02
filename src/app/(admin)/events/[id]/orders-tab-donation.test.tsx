/** @vitest-environment happy-dom */
import { type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { formatMoney } from "@/lib/currencies";
import { OrdersTab } from "./orders-tab";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {} }),
}));

type TestOrder = ComponentProps<typeof OrdersTab>["orders"][number];

const order: TestOrder = {
  id: "order-1234abcd",
  status: "paid",
  buyer_first_name: "Sample",
  buyer_last_name: "Buyer",
  buyer_email: "sample@example.com",
  total_cents: 109999,
  refund_cents: 0,
  paid_at: "2026-12-20T08:00:00.000Z",
  created_at: "2026-12-20T08:00:00.000Z",
  contact_resolution: "matched",
  payment_provider: "payfast",
  provider_payment_id: null,
  currency: "ZAR",
};

function totalCell(o: TestOrder): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    <OrdersTab eventId="event-1" currency="ZAR" orders={[o]} />
  );
  const cell = host.querySelectorAll<HTMLElement>("tbody tr td")[2];
  if (!cell) throw new Error("Order total cell was not rendered");
  return cell;
}

describe("event Orders tab donations", () => {
  it("shows a muted gift line under the total when the buyer added a donation", () => {
    const cell = totalCell({ ...order, donation_cents: 10000 });
    expect(cell.children[0].textContent).toBe(formatMoney(109999, "ZAR"));
    const expected = "incl. " + formatMoney(10000, "ZAR") + " gift";
    expect(expected).toMatch(/^incl\. R100[.,]00 gift$/);
    const gift = Array.from(cell.querySelectorAll("div")).find(
      (el) => el.textContent === expected
    );
    expect(gift).toBeDefined();
    expect(gift?.className).toBe("text-xs text-muted-foreground whitespace-nowrap");
  });

  it("formats the gift using the order currency", () => {
    const cell = totalCell({ ...order, currency: "USD", donation_cents: 10000 });
    expect(cell.textContent).toContain("incl. $100.00 gift");
  });

  it.each([
    ["zero", 0],
    ["undefined", undefined],
  ] as const)("does not show a gift line when the donation is %s", (_label, donation) => {
    const cell = totalCell({ ...order, total_cents: 99999, donation_cents: donation });
    expect(cell.children[0].textContent).toBe(formatMoney(99999, "ZAR"));
    expect(cell.textContent).not.toContain("gift");
  });
});
