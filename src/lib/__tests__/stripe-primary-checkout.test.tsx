/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children?: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

import { MissioStorefront } from "@/app/(public)/e/[slug]/missio-storefront";
import { CheckoutForm } from "@/app/(public)/store/checkout/checkout-form";
import { isPayfastEnabled } from "@/lib/payfast-enabled";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root | null = null;
const fetchMock = vi.fn();

beforeEach(() => {
  window.localStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_PAYFAST_ENABLED", undefined);
  Element.prototype.scrollIntoView = vi.fn();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) => {
    if (url === "/api/store/quote") {
      return new Response(JSON.stringify({
        ok: true, error: null,
        items: [{ ok: true, title: "Sample shirt", variant: null, quantity: 1, unitCents: 18000, totalCents: 18000, ships: false, productId: "p1", cover: null }],
        subtotalCents: 18000, deliveryCents: 0, discountCents: 0, totalCents: 18000,
        needsShipping: false, fulfilment: "none", deliveryAvailable: false, fulfilmentOptions: [],
      }), { status: 200 });
    }
    if (url === "/api/store/shipping") {
      return new Response(JSON.stringify({ country: "ZA", provinces: [], feeCents: 0, deliveryEnabled: false }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

async function fill(selector: string, value: string) {
  const node = host.querySelector<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(node: HTMLElement) {
  await act(async () => { node.click(); });
}

async function mountMissio(currency = "ZAR") {
  await act(async () => {
    root!.render(<MissioStorefront
      event={{
        id: "event-1", title: "Sample Camp", description: null, location: "Sample Hall",
        start_date: "2027-03-01", end_date: "2027-03-02", start_time: null, end_time: null,
        logo_url: null, currency,
      }}
      ticketTypes={[{
        id: "ticket-1", name: "General pass", description: null, pricing_mode: "fixed",
        display_price_cents: 99999, target_net_cents: 99999, capacity: null, quantity_sold: 0,
        max_per_order: null, sales_start_at: null, sales_end_at: null,
      }]}
      checkoutQuestions={[]}
      buyerFields={[]}
    />);
  });
  await click(host.querySelector<HTMLButtonElement>('[aria-label="Add one"]')!);
  await fill("#wo-fn", "Alex");
  await fill("#wo-ln", "Sample");
  await fill("#wo-em", "alex@example.com");
  await click(host.querySelector<HTMLInputElement>("#wo-consent input")!);
}

async function mountStore(methods = { card: true, eft: true, stripe: true }) {
  window.localStorage.setItem("ffsa-store-cart-v1", JSON.stringify([{ key: "k1", productId: "p1", quantity: 1, purpose: "self" }]));
  await act(async () => { root!.render(<CheckoutForm methods={methods} cancelled={false} />); });
  await act(async () => {});
}

const missioButtons = () => Array.from(host.querySelectorAll<HTMLButtonElement>(".wo-pay button"));
const storeButtons = () => Array.from(host.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"));
const submitted = (suffix: string) => fetchMock.mock.calls
  .filter(([url]) => String(url).endsWith(suffix))
  .map(([, init]) => JSON.parse(String((init as RequestInit).body)));

describe("PayFast visibility flag", () => {
  it.each([undefined, "", "true", "1", "on", "FALSE"])("keeps PayFast enabled for %s", (value) => {
    vi.stubEnv("NEXT_PUBLIC_PAYFAST_ENABLED", value);
    expect(isPayfastEnabled()).toBe(true);
  });
  it.each(["false", "0", "off"])("disables PayFast for %s", (value) => {
    vi.stubEnv("NEXT_PUBLIC_PAYFAST_ENABLED", value);
    expect(isPayfastEnabled()).toBe(false);
  });
});

describe("Missio checkout payment options", () => {
  it("puts the primary PAY BY CARD Stripe button first and shows PayFast by default", async () => {
    await mountMissio();
    const buttons = missioButtons();
    expect(buttons).toHaveLength(2);
    expect(buttons[0].textContent).toContain("PAY BY CARD");
    expect(buttons[0].className).toBe("wo-paybtn");
    expect(buttons[1].textContent).toContain("PAYFAST");
    expect(buttons[1].className).toBe("wo-paybtn-alt");
    expect(buttons[0].disabled).toBe(false);

    await click(buttons[0]);
    await click(buttons[1]);
    await click(host.querySelector<HTMLButtonElement>(".wo-sticky-btn")!);
    expect(submitted("/checkout").map((b) => b.payment_provider)).toEqual(["stripe", "payfast", "stripe"]);
  });

  it('hides PayFast when the flag is "false"', async () => {
    vi.stubEnv("NEXT_PUBLIC_PAYFAST_ENABLED", "false");
    await mountMissio();
    const buttons = missioButtons();
    expect(buttons).toHaveLength(1);
    expect(buttons[0].textContent).toContain("PAY BY CARD");
    expect(buttons[0].className).toBe("wo-paybtn");
    expect(host.querySelector(".wo-pay")!.textContent).not.toMatch(/payfast/i);
    await click(host.querySelector<HTMLButtonElement>(".wo-sticky-btn")!);
    expect(submitted("/checkout").map((b) => b.payment_provider)).toEqual(["stripe"]);
  });

  it("offers only card payment for non-ZAR events", async () => {
    await mountMissio("USD");
    expect(missioButtons().map((b) => b.className)).toEqual(["wo-paybtn"]);
    expect(missioButtons()[0].textContent).toContain("PAY BY CARD");
  });
});

describe("Store checkout payment options", () => {
  it("selects the primary PAY BY CARD Stripe option first and shows PayFast by default", async () => {
    await mountStore();
    const buttons = storeButtons();
    expect(buttons).toHaveLength(3);
    expect(buttons[0].textContent).toContain("PAY BY CARD");
    expect(buttons[0].getAttribute("aria-pressed")).toBe("true");
    expect(buttons[0].classList.contains("bg-ink")).toBe(true);
    expect(buttons[1].textContent).toContain("PayFast");
    expect(buttons[1].getAttribute("aria-pressed")).toBe("false");
    expect(buttons[1].classList.contains("bg-ink")).toBe(false);
    expect(host.querySelector('button[type="submit"]')!.textContent).toBe("PAY BY CARD");
  });

  it('hides PayFast when the flag is "false"', async () => {
    vi.stubEnv("NEXT_PUBLIC_PAYFAST_ENABLED", "false");
    await mountStore();
    const buttons = storeButtons();
    expect(buttons).toHaveLength(2);
    expect(buttons[0].textContent).toContain("PAY BY CARD");
    expect(buttons[0].getAttribute("aria-pressed")).toBe("true");
    expect(host.textContent).not.toMatch(/payfast/i);
    expect(buttons.some((b) => b.textContent?.includes("South African bank"))).toBe(true);
  });

  it("keeps the remaining available methods when Stripe is unavailable", async () => {
    await mountStore({ card: true, eft: false, stripe: false });
    expect(storeButtons()).toHaveLength(1);
    expect(storeButtons()[0].textContent).toContain("PayFast");
    expect(storeButtons()[0].getAttribute("aria-pressed")).toBe("true");
  });
});
