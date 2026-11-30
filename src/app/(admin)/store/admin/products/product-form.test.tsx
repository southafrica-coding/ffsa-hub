/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const { refresh, toast } = vi.hoisted(() => ({
  refresh: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));
vi.mock("sonner", () => ({ toast }));

import { ProductForm } from "./product-form";
import type { StoreProduct } from "@/lib/store/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement, root: Root | null = null;
let bodies: Array<Record<string, unknown>>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

function merch(over: Partial<StoreProduct> = {}): StoreProduct {
  return {
    id: "p1",
    title: "FFSA Hoodie",
    slug: "ffsa-hoodie",
    subtitle: null,
    description: null,
    kind: "physical",
    status: "draft",
    price_cents: 18000,
    currency: "ZAR",
    subscription_months: null,
    cover_image_url: null,
    ships: true,
    allow_delivery: false,
    allow_collect: true,
    delivery_fee_cents: 0,
    is_preorder: false,
    preorder_ships_on: null,
    allow_gift: false,
    allow_code_packs: false,
    offer_pdf: false,
    sort_order: 100,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    ...over,
  } as StoreProduct;
}

async function mount(product?: StoreProduct) {
  bodies = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      bodies.push(body);
      return json(200, { product: { id: "p1" } });
    })
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root!.render(<ProductForm product={product} />); });
  await act(async () => {});
}
const text = () => host.textContent ?? "";
const allow = () => host.querySelector<HTMLElement>("#allow-shipping");
const save = () => act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  vi.unstubAllGlobals();
});

describe("Allow shipping toggle", () => {
  it("is off by default on a merch product and is sent as allow_delivery", async () => {
    await mount(merch());
    expect(text()).toContain("Allow shipping");
    expect(allow()).toBeTruthy();
    await save();
    expect(bodies[0].allow_delivery).toBe(false);
  });

  it("sends allow_delivery true once turned on", async () => {
    await mount(merch());
    await act(async () => { allow()!.click(); });
    await save();
    expect(bodies[0].allow_delivery).toBe(true);
  });

  it("starts on when the product already allows shipping", async () => {
    await mount(merch({ allow_delivery: true }));
    await save();
    expect(bodies[0].allow_delivery).toBe(true);
  });

  it("is hidden on a digital product and saves allow_delivery false", async () => {
    await mount(merch({ kind: "digital", ships: false, allow_collect: false, title: "Year End Review", slug: "year-end-review" }));
    expect(text()).not.toContain("Allow shipping");
    expect(allow()).toBeNull();
    await save();
    expect(bodies[0].allow_delivery).toBe(false);
  });
});
