/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children?: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

import { CheckoutForm } from "./checkout-form";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement, root: Root | null = null;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

type Calls = { quote: number; checkout: Array<Record<string, unknown>> };
let calls: Calls;
let checkoutReply: () => Response;

function quoteBody(needsShipping: boolean) {
  return {
    ok: true,
    error: null,
    items: [{ ok: true, title: "Year End Review", variant: null, quantity: 1, unitCents: 18000, totalCents: 18000, ships: needsShipping, productId: "p1", cover: null }],
    subtotalCents: 18000,
    deliveryCents: 0,
    totalCents: 18000,
    needsShipping,
    fulfilment: needsShipping ? "collect" : "none",
  };
}

function mockNetwork(opts: { fee: number | null; needsShipping?: boolean }) {
  calls = { quote: 0, checkout: [] };
  checkoutReply = () => json(200, { next: "/store/thanks?x=1" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/store/shipping") return json(200, { fee_cents: opts.fee });
      if (url === "/api/store/quote") {
        calls.quote++;
        return json(200, quoteBody(opts.needsShipping ?? true));
      }
      if (url === "/api/store/checkout") {
        calls.checkout.push(JSON.parse(String(init?.body)));
        return checkoutReply();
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
const chooseShip = () => act(async () => { radio("ship").click(); });
const submit = () => act(async () => { $<HTMLFormElement>("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const text = () => (host.textContent ?? "").replace(/\u00a0/g, " ");

beforeEach(() => {
  window.localStorage.clear();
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
    expect(radio("pickup").checked).toBe(true);
    expect(radio("ship").checked).toBe(false);
    expect(text()).toContain("Collect at base");
    expect(text()).toContain("Ship in South Africa");
    expect(text()).toContain("R 95");
    expect($('[data-testid="shipping-fields"]')).toBeNull();
    // the optional phone in "Your details" is still there for pickup
    expect(text()).toContain("Phone (optional)");
    expect(text()).toMatch(/Collect at base\s*Free/);
  });

  it("shows address fields with the right attributes once shipping is picked", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    await chooseShip();
    expect($('[data-testid="shipping-fields"]')).not.toBeNull();
    expect(el("ship-line1").autocomplete).toBe("address-line1");
    expect(el("ship-line2").autocomplete).toBe("address-line2");
    expect(el("ship-city").autocomplete).toBe("address-level2");
    expect(el("ship-province").tagName).toBe("SELECT");
    expect(el("ship-postal_code").getAttribute("inputmode")).toBe("numeric");
    expect(el("ship-phone").getAttribute("type")).toBe("tel");
    expect(el("ship-phone").getAttribute("inputmode")).toBe("tel");
    expect(el("ship-phone").autocomplete).toBe("tel");
    const options = Array.from(el("ship-province").querySelectorAll("option")).map((o) => o.textContent);
    expect(options).toHaveLength(10);
    expect(options).toContain("Western Cape");
    // one phone field, not two
    expect(text()).not.toContain("Phone (optional)");
    expect(host.querySelectorAll('input[type="tel"]')).toHaveLength(1);
  });

  it("adds the fee to the totals and takes it off again for pickup", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    await chooseShip();
    expect(text()).toMatch(/Shipping\s*R 95/);
    expect(text()).toMatch(/Subtotal\s*R 180/);
    expect(text()).toMatch(/Total\s*R 275/);
    await act(async () => { radio("pickup").click(); });
    expect(text()).toMatch(/Collect at base\s*Free/);
    expect(text()).toMatch(/Total\s*R 180/);
  });

  it("offers collection only when shipping is off or the fee can't be read", async () => {
    mockNetwork({ fee: null });
    await mount();
    expect(host.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    expect(text()).toContain("Collect from reception at the base");
  });

  it("offers no delivery choice for a digital-only cart", async () => {
    mockNetwork({ fee: 9500, needsShipping: false });
    await mount();
    expect(host.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    expect(text()).not.toContain("Ship in South Africa");
  });
});

describe("checkout submit", () => {
  it("blocks an empty shipped order, shows inline errors and focuses the first one", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    await typeBuyer();
    await chooseShip();
    await submit();
    expect(calls.checkout).toHaveLength(0);
    const alerts = Array.from(host.querySelectorAll('[role="alert"]')).map((n) => n.textContent);
    expect(alerts).toEqual(expect.arrayContaining([expect.stringMatching(/street address/), expect.stringMatching(/town or city/), expect.stringMatching(/province/), expect.stringMatching(/4-digit/), expect.stringMatching(/phone number/)]));
    expect(document.activeElement).toBe(el("ship-line1"));
    expect(el("ship-line1").getAttribute("aria-invalid")).toBe("true");
    expect(el("ship-line1").getAttribute("aria-describedby")).toBe("ship-line1-error");
  });

  it("clears a field's error as soon as it is edited", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    await typeBuyer();
    await chooseShip();
    await submit();
    await type("ship-city", "Potchefstroom");
    expect(host.querySelector("#ship-city-error")).toBeNull();
    expect(host.querySelector("#ship-line1-error")).not.toBeNull();
  });

  it("focuses the first error that is not the top field", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    await typeBuyer();
    await chooseShip();
    await type("ship-line1", "12 Church Street");
    await type("ship-city", "Potchefstroom");
    await type("ship-province", "North West");
    await type("ship-postal_code", "2531");
    await submit();
    expect(calls.checkout).toHaveLength(0);
    expect(document.activeElement).toBe(el("ship-phone"));
  });

  it("sends the address, phone and fulfilment for a valid shipped order", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    await typeBuyer();
    await chooseShip();
    await type("ship-line1", "12 Church Street");
    await type("ship-city", "Potchefstroom");
    await type("ship-province", "North West");
    await type("ship-postal_code", "25a31");
    await type("ship-phone", "082 123 4567");
    expect(el("ship-postal_code").value).toBe("2531");
    await submit();
    expect(calls.checkout).toHaveLength(1);
    expect(calls.checkout[0]).toMatchObject({
      fulfilment: "ship",
      shipping_address: { line1: "12 Church Street", line2: null, city: "Potchefstroom", province: "North West", postal_code: "2531" },
      phone: "0821234567",
      buyer: { name: "Jordan Hale", email: "jordan.hale@example.com", phone: "082 123 4567" },
    });
    expect(push).toHaveBeenCalledWith("/store/thanks?x=1");
  });

  it("sends a pickup order exactly as before: legacy fulfilment, no address", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    await typeBuyer();
    await submit();
    expect(calls.checkout).toHaveLength(1);
    expect(calls.checkout[0].fulfilment).toBe("collect");
    expect(calls.checkout[0]).not.toHaveProperty("shipping_address");
    expect(calls.checkout[0]).not.toHaveProperty("phone");
  });

  it("maps a refused shipped order by code and never shows the server's text", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    checkoutReply = () => json(400, { error: "violates check constraint store_orders_postal", code: "postal_code_invalid" });
    await typeBuyer();
    await chooseShip();
    await type("ship-line1", "12 Church Street");
    await type("ship-city", "Potchefstroom");
    await type("ship-province", "North West");
    await type("ship-postal_code", "2531");
    await type("ship-phone", "0821234567");
    await submit();
    expect(text()).not.toContain("store_orders_postal");
    expect(text()).toMatch(/4-digit postal code/);
    expect(document.activeElement).toBe(el("ship-postal_code"));
  });

  it("shows the generic line for an unknown failure on a shipped order", async () => {
    mockNetwork({ fee: 9500 });
    await mount();
    checkoutReply = () => json(500, { error: "secret stack trace" });
    await typeBuyer();
    await chooseShip();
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
