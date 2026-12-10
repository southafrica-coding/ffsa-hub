/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children?: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

import { CheckoutForm } from "./checkout-form";
import { SA_PROVINCES } from "@/lib/store/shipping-client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement, root: Root | null = null;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

type Calls = { quote: Array<Record<string, unknown>>; checkout: Array<Record<string, unknown>>; coupon: Array<Record<string, unknown>> };
let calls: Calls;
let checkoutReply: () => Response;
let quoteOverride: ((body: Record<string, unknown>) => Response | null) | null = null;

function quoteBody(opts: { fee: number | null; needsShipping: boolean; options: Array<"collect" | "delivery">; fulfilment: string; deliveryCents: number }) {
  const sub = 18000;
  const deliveryCents = opts.deliveryCents;
  return {
    ok: true,
    error: null,
    items: [{ ok: true, title: "Year End Review", variant: null, quantity: 1, unitCents: sub, totalCents: sub, ships: opts.needsShipping, productId: "p1", cover: null }],
    subtotalCents: sub,
    deliveryCents,
    discountCents: 0,
    totalCents: sub + deliveryCents,
    needsShipping: opts.needsShipping,
    fulfilment: opts.fulfilment,
    deliveryAvailable: opts.options.includes("delivery"),
    deliveryFeeCents: opts.options.includes("delivery") ? opts.fee : null,
    fulfilmentOptions: opts.options,
  };
}

function mockNetwork(opts: { fee: number | null; needsShipping?: boolean; options?: Array<"collect" | "delivery">; deliveryEnabled?: boolean }) {
  const needsShipping = opts.needsShipping ?? true;
  const options = opts.options ?? (needsShipping ? (["collect", "delivery"] as const) : []);
  const deliveryEnabled = opts.deliveryEnabled ?? (opts.fee !== null && options.includes("delivery"));
  calls = { quote: [], checkout: [], coupon: [] };
  checkoutReply = () => json(200, { next: "/store/thanks?x=1" });
  quoteOverride = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/store/shipping") {
        return json(200, { country: "ZA", provinces: [...SA_PROVINCES], feeCents: opts.fee, deliveryEnabled });
      }
      if (url === "/api/store/quote") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        calls.quote.push(body);
        const over = quoteOverride?.(body);
        if (over) return over;
        const delivery = body.fulfilment === "delivery" && options.includes("delivery") && opts.fee != null;
        return json(200, quoteBody({ fee: opts.fee, needsShipping, options: [...options], fulfilment: delivery ? "delivery" : needsShipping ? "collect" : "none", deliveryCents: delivery ? (opts.fee ?? 0) : 0 }));
      }
      if (url === "/api/store/checkout") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        calls.checkout.push(body);
        return checkoutReply();
      }
      if (url === "/api/store/coupon/validate") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        calls.coupon.push(body);
        return json(200, { ok: true, code: body.code, summary: "20% off", subtotalCents: 18000, deliveryCents: body.fulfilment === "delivery" ? (opts.fee ?? 0) : 0, discountCents: 3600, totalCents: 18000 - 3600 + (body.fulfilment === "delivery" ? (opts.fee ?? 0) : 0) });
      }
      return json(404, {});
    })
  );
}

async function mount() {
  window.localStorage.setItem("ffsa-store-cart-v1", JSON.stringify([{ key: "k1", productId: "p1", quantity: 1, purpose: "self" }]));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<CheckoutForm methods={{ card: true, eft: true, stripe: false }} cancelled={false} />);
  });
  await act(async () => {});
}

const $ = <T extends Element>(sel: string) => host.querySelector(sel) as T;
const el = (id: string) => document.getElementById(id) as HTMLInputElement & HTMLSelectElement;
const radio = (value: string) => $<HTMLInputElement>(`input[type="radio"][value="${value}"]`);

async function type(id: string, value: string) {
  const node = el(id);
  const proto = node.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(node, value);
    node.dispatchEvent(new Event(node.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
}
async function typeBuyer() {
  const [name, email] = Array.from(host.querySelectorAll<HTMLInputElement>("input[autocomplete='name'], input[autocomplete='email']"));
  for (const [node, v] of [[name, "Jordan Hale"], [email, "jordan.hale@example.com"]] as const) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(node, v);
      node.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
}
const chooseDelivery = () => act(async () => { radio("delivery").closest("label")!.click(); });
const submit = () => act(async () => { $<HTMLFormElement>("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const text = () => (host.textContent ?? "").replace(/\u00a0/g, " ");

beforeEach(() => {
  window.localStorage.clear();
  push.mockReset();
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  vi.unstubAllGlobals();
});

describe("checkout delivery choice", () => {
  it("defaults to collecting at the base: free, no address or phone fields", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    expect(radio("collect").checked).toBe(true);
    expect(radio("delivery").checked).toBe(false);
    expect(text()).toContain("Collect at base");
    expect(text()).toContain("Ship in South Africa");
    expect(text()).toContain("R 95");
    expect($('[data-testid="shipping-fields"]')).toBeNull();
    expect(text()).toContain("Phone (optional)");
    expect(text()).toMatch(/Collect at base\s*Free/);
  });

  it("shows address fields with the right attributes once shipping is picked, including suburb", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    await chooseDelivery();
    await act(async () => {});
    expect($('[data-testid="shipping-fields"]')).not.toBeNull();
    expect(el("ship-line1").autocomplete).toBe("address-line1");
    expect(el("ship-line2").autocomplete).toBe("address-line2");
    expect(el("ship-suburb").autocomplete).toBe("address-level3");
    expect(el("ship-city").autocomplete).toBe("address-level2");
    expect(el("ship-province").tagName).toBe("SELECT");
    expect(el("ship-postal_code").getAttribute("inputmode")).toBe("numeric");
    expect(el("ship-phone").getAttribute("type")).toBe("tel");
    expect(el("ship-phone").getAttribute("inputmode")).toBe("tel");
    expect(el("ship-phone").autocomplete).toBe("tel");
    const options = Array.from(el("ship-province").querySelectorAll("option")).map((o) => o.textContent);
    expect(options).toHaveLength(10);
    expect(options).toContain("Western Cape");
    expect(text()).not.toContain("Phone (optional)");
    expect(host.querySelectorAll('input[type="tel"]')).toHaveLength(1);
  });

  it("re-quotes with fulfilment delivery and shows the fee in the totals", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    await chooseDelivery();
    await act(async () => {});
    expect(calls.quote.some((q) => q.fulfilment === "delivery")).toBe(true);
    expect(text()).toMatch(/Shipping\s*R 95/);
    expect(text()).toMatch(/Subtotal\s*R 180/);
    expect(text()).toMatch(/Total\s*R 275/);
    await act(async () => { radio("collect").closest("label")!.click(); });
    await act(async () => {});
    expect(text()).toMatch(/Collect at base\s*Free/);
    expect(text()).toMatch(/Total\s*R 180/);
  });

  it("shows collect-only, with a short note, when the quote only offers collection", async () => {
    mockNetwork({ fee: 9500, options: ["collect"], deliveryEnabled: true });
    await mount();
    expect(host.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    expect($('[data-testid="collect-only"]')).not.toBeNull();
    expect(text()).toContain("Shipping isn't available for these items");
    expect(text()).not.toContain("Ship in South Africa");
  });

  it("shows collect-only when the public fee is unset and delivery is off", async () => {
    mockNetwork({ fee: null, options: ["collect", "delivery"], deliveryEnabled: false });
    await mount();
    expect(host.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    expect($('[data-testid="collect-only"]')).not.toBeNull();
  });

  it("offers no delivery section for a digital-only cart", async () => {
    mockNetwork({ fee: 9500, needsShipping: false, options: [], deliveryEnabled: true });
    await mount();
    expect(host.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    expect($('[data-testid="collect-only"]')).toBeNull();
    expect(text()).not.toContain("Ship in South Africa");
  });
});

describe("checkout submit", () => {
  it("blocks an empty shipped order, shows inline errors and focuses the first one", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    await typeBuyer();
    await chooseDelivery();
    await act(async () => {});
    await submit();
    expect(calls.checkout).toHaveLength(0);
    const alerts = Array.from(host.querySelectorAll('[role="alert"]')).map((n) => n.textContent);
    expect(alerts).toEqual(expect.arrayContaining([expect.stringMatching(/street address/), expect.stringMatching(/town or city/), expect.stringMatching(/province/), expect.stringMatching(/4 digits/), expect.stringMatching(/phone number/)]));
    expect(document.activeElement).toBe(el("ship-line1"));
    expect(el("ship-line1").getAttribute("aria-invalid")).toBe("true");
  });

  it("sends delivery_address (no country), fulfilment delivery, and a normalised buyer.phone", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    await typeBuyer();
    await chooseDelivery();
    await act(async () => {});
    await type("ship-line1", "12 Church Street");
    await type("ship-suburb", "Grimbeek Park");
    await type("ship-city", "Potchefstroom");
    await type("ship-province", "North West");
    await type("ship-postal_code", "25a31");
    await type("ship-phone", "082 123 4567");
    expect(el("ship-postal_code").value).toBe("2531");
    await submit();
    expect(calls.checkout).toHaveLength(1);
    expect(calls.checkout[0]).toMatchObject({
      fulfilment: "delivery",
      delivery_address: { line1: "12 Church Street", suburb: "Grimbeek Park", city: "Potchefstroom", province: "North West", postal_code: "2531" },
      buyer: { name: "Jordan Hale", email: "jordan.hale@example.com", phone: "+27821234567" },
    });
    expect(calls.checkout[0]).not.toHaveProperty("phone");
    expect(calls.checkout[0].delivery_address).not.toHaveProperty("country");
    expect(calls.checkout[0].delivery_address).not.toHaveProperty("line2");
    expect(push).toHaveBeenCalledWith("/store/thanks?x=1");
  });

  it("sends a collect order with fulfilment collect and no address", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    await typeBuyer();
    await submit();
    expect(calls.checkout).toHaveLength(1);
    expect(calls.checkout[0].fulfilment).toBe("collect");
    expect(calls.checkout[0]).not.toHaveProperty("delivery_address");
  });

  it("sends fulfilment none for a digital-only cart", async () => {
    mockNetwork({ fee: 9500, needsShipping: false, options: [] });
    await mount();
    await typeBuyer();
    await submit();
    expect(calls.checkout[0].fulfilment).toBe("none");
    expect(calls.checkout[0]).not.toHaveProperty("delivery_address");
  });

  it("maps a refused shipped order by code and never shows the server's text", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    checkoutReply = () => json(400, { error: "violates check constraint store_orders_postal", code: "invalid_postal_code", field: "delivery_address.postal_code" });
    await typeBuyer();
    await chooseDelivery();
    await act(async () => {});
    await type("ship-line1", "12 Church Street");
    await type("ship-city", "Potchefstroom");
    await type("ship-province", "North West");
    await type("ship-postal_code", "2531");
    await type("ship-phone", "0821234567");
    await submit();
    expect(text()).not.toContain("store_orders_postal");
    expect(text()).toMatch(/4 digits/);
    expect(document.activeElement).toBe(el("ship-postal_code"));
  });

  it("falls back to collect with an inline note when checkout returns delivery_unavailable", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    checkoutReply = () => json(400, { error: "secret cart rule", code: "delivery_unavailable", field: "fulfilment" });
    await typeBuyer();
    await chooseDelivery();
    await act(async () => {});
    await type("ship-line1", "12 Church Street");
    await type("ship-city", "Potchefstroom");
    await type("ship-province", "North West");
    await type("ship-postal_code", "2531");
    await type("ship-phone", "0821234567");
    await submit();
    expect(text()).not.toContain("secret cart rule");
    expect(text()).toMatch(/isn't available/);
    expect($('[data-testid="collect-only"]')).not.toBeNull();
    expect(host.querySelectorAll('input[type="radio"]')).toHaveLength(0);
  });

  it("falls back to collect with a note when the quote refuses delivery", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    quoteOverride = (body) => (body.fulfilment === "delivery" ? json(400, { error: "leaky", code: "delivery_unavailable", field: "fulfilment" }) : null);
    await chooseDelivery();
    await act(async () => {});
    expect(text()).not.toContain("leaky");
    expect(text()).toMatch(/isn't available/);
    expect($('[data-testid="collect-only"]')).not.toBeNull();
  });

  it("shows the generic line for an unknown failure on a shipped order", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    checkoutReply = () => json(500, { error: "secret stack trace" });
    await typeBuyer();
    await chooseDelivery();
    await act(async () => {});
    await type("ship-line1", "12 Church Street");
    await type("ship-city", "Potchefstroom");
    await type("ship-province", "North West");
    await type("ship-postal_code", "2531");
    await type("ship-phone", "0821234567");
    await submit();
    expect(text()).not.toContain("secret stack trace");
    expect(text()).toContain("We couldn't start checkout");
  });
});

describe("printed Year-End Review in the cart", () => {
  const printedQuote = (over: Record<string, unknown> = {}) => (body: Record<string, unknown>) => {
    void body;
    return json(200, {
      ok: true,
      error: null,
      items: [{ ok: true, title: "Year-End Review 2026 (Printed)", variant: null, quantity: 1, unitCents: 32000, totalCents: 32000, ships: true, preorder: { label: "15 February 2027", printed: true }, productId: "p1", cover: null }],
      subtotalCents: 32000,
      deliveryCents: 0,
      discountCents: 0,
      totalCents: 32000,
      needsShipping: true,
      fulfilment: "collect",
      deliveryAvailable: false,
      deliveryFeeCents: null,
      fulfilmentOptions: ["collect"],
      ...over,
    });
  };

  // Like prod: no store-wide fee, delivery "off" in the public settings. The quote prices R 60 for the printed book.
  const shipQuote = (body: Record<string, unknown>) => {
    const ship = body.fulfilment === "delivery";
    return printedQuote({ deliveryAvailable: true, deliveryFeeCents: 6000, fulfilmentOptions: ["collect", "delivery"], fulfilment: ship ? "delivery" : "collect", deliveryCents: ship ? 6000 : 0, totalCents: ship ? 38000 : 32000 })(body);
  };

  it("says printed copies can't be shipped or collected until 15 February 2027, before the choice and before Pay", async () => {
    mockNetwork({ fee: null, options: ["collect"], deliveryEnabled: false });
    quoteOverride = shipQuote;
    await mount();
    const note = $('[data-printed-notice]');
    expect(note).not.toBeNull();
    expect(note.textContent).toContain("Printed copies can't be shipped or collected until 15 February 2027.");
    expect(note.textContent).not.toMatch(/collect-only/);
    expect(text()).toContain("Preorder, ready 15 February 2027");
    expect(text()).toContain("R 320");
    const order = Array.from(host.querySelectorAll("[data-printed-notice], .section-bar-title")).map((n) => (n.hasAttribute("data-printed-notice") ? "notice" : n.textContent));
    expect(order.indexOf("notice")).toBeGreaterThan(-1);
    expect(order.indexOf("notice")).toBeLessThan(order.indexOf("Delivery"));
    expect(order.indexOf("notice")).toBeLessThan(order.indexOf("Pay"));
  });

  it("offers shipping for R 60 even with no store-wide fee, and collection free", async () => {
    mockNetwork({ fee: null, options: ["collect"], deliveryEnabled: false });
    quoteOverride = shipQuote;
    await mount();
    expect(host.querySelectorAll('input[type="radio"][name="fulfilment"]')).toHaveLength(2);
    expect(text()).toMatch(/Ship in South Africa\s*R 60/);
    expect(text()).toMatch(/Collect\s*Free/);
    // One phrase for collection, the same as the product page and the emails.
    expect(text()).toContain("Collect from our offices at the base in Potchefstroom. We'll email you when it's ready.");
    expect(text()).not.toContain("Collect at base");
    expect(text()).not.toContain("reception");
    expect(text()).toMatch(/Total\s*R 320/);
    await act(async () => { radio("delivery").closest("label")!.click(); });
    await act(async () => {});
    expect(calls.quote.at(-1)).toMatchObject({ fulfilment: "delivery" });
    expect(text()).toMatch(/Shipping\s*R 60/);
    expect(text()).toMatch(/Total\s*R 380/);
    await act(async () => { radio("collect").closest("label")!.click(); });
    await act(async () => {});
    expect(text()).toMatch(/Total\s*R 320/);
  });

  it("a printed book with a collect-only item: collection only", async () => {
    mockNetwork({ fee: null, options: ["collect"], deliveryEnabled: false });
    quoteOverride = printedQuote();
    await mount();
    expect(host.querySelectorAll('input[type="radio"][name="fulfilment"]')).toHaveLength(0);
    expect($('[data-testid="collect-only"]')).not.toBeNull();
    expect($('[data-printed-notice]')).not.toBeNull();
    expect($('[data-testid="collect-only"]').textContent).toContain("Collect from our offices at the base in Potchefstroom");
    expect(text()).not.toContain("reception");
    expect(text()).not.toContain("Collect at base");
  });

  it("the order summary names our offices for collection, and Shipping when shipping is chosen", async () => {
    mockNetwork({ fee: null, options: ["collect"], deliveryEnabled: false });
    quoteOverride = shipQuote;
    await mount();
    expect(text()).toMatch(/Collect from our offices at the base in Potchefstroom\s*Free/);
    await act(async () => { radio("delivery").closest("label")!.click(); });
    await act(async () => {});
    expect(text()).toMatch(/Shipping\s*R 60/);
    expect(text()).not.toMatch(/Collect from our offices at the base in Potchefstroom\s*Free/);
  });

  it("shows no printed notice for an ordinary cart", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    expect($('[data-printed-notice]')).toBeNull();
  });

  it("a caps-only (or any non-printed) cart keeps its current collection wording", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    expect(text()).toContain("Collect at base");
    expect(text()).toContain("Collect from reception in Potchefstroom. We'll email you when it's ready.");
    expect(text()).not.toContain("our offices");
    // collect-only box (caps can't be shipped)
    act(() => root?.unmount());
    host.remove();
    mockNetwork({ fee: null, options: ["collect"], deliveryEnabled: false });
    await mount();
    expect($('[data-testid="collect-only"]').textContent).toContain("Collect from reception at the base");
    expect($('[data-testid="collect-only"]').textContent).toContain("Potchefstroom.");
    expect(text()).toMatch(/Collect at base\s*Free/);
    expect(text()).not.toContain("our offices");
  });
});
