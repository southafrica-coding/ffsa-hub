/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShippingFeeForm } from "./shipping-fee-form";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement, root: Root | null = null;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
let puts: Array<Record<string, unknown>>;

function network(opts: { load: Response; save?: Response }) {
  puts = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        puts.push(JSON.parse(String(init.body)));
        return opts.save ?? json(200, { fee_cents: 0 });
      }
      return opts.load;
    })
  );
}
async function mount(canManage = true) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root!.render(<ShippingFeeForm canManage={canManage} />); });
  await act(async () => {});
}
const input = () => host.querySelector<HTMLInputElement>("#shipping-fee")!;
async function type(v: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), v);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const save = () => act(async () => { host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const text = () => (host.textContent ?? "").replace(/\u00a0/g, " ");

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  vi.unstubAllGlobals();
});

describe("admin shipping fee", () => {
  it("shows the current fee in rand", async () => {
    network({ load: json(200, { fee_cents: 8500 }) });
    await mount();
    expect(input().value).toBe("85");
    expect(text()).toContain("Buyers pay R 85 to ship an order.");
  });

  it("says nothing is set when the fee is null", async () => {
    network({ load: json(200, { fee_cents: null }) });
    await mount();
    expect(input().value).toBe("");
    expect(text()).toContain("No fee is set");
  });

  it("saves rand as cents and shows the saved state", async () => {
    network({ load: json(200, { fee_cents: 8500 }), save: json(200, { fee_cents: 9050 }) });
    await mount();
    await type("90.50");
    await save();
    expect(puts).toEqual([{ fee_cents: 9050 }]);
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Saved");
    expect(input().value).toBe("90.5".padEnd(5, "0"));
  });

  it("refuses a bad amount without calling the server", async () => {
    network({ load: json(200, { fee_cents: 8500 }) });
    await mount();
    await type("lots");
    await save();
    expect(puts).toHaveLength(0);
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/amount in rand/);
  });

  it("maps a failed save by status, not by server text", async () => {
    network({ load: json(200, { fee_cents: 8500 }), save: json(500, { error: "pg: relation store_settings missing" }) });
    await mount();
    await type("95");
    await save();
    const alert = host.querySelector('[role="alert"]')?.textContent ?? "";
    expect(alert).toMatch(/couldn't save/);
    expect(alert).not.toContain("store_settings");
  });

  it("offers a retry when the fee can't be loaded", async () => {
    network({ load: json(500, { error: "boom" }) });
    await mount();
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/couldn't load/);
    expect(text()).toContain("Try again");
  });

  it("is read-only without manage access", async () => {
    network({ load: json(200, { fee_cents: 8500 }) });
    await mount(false);
    expect(input().disabled).toBe(true);
    expect(host.querySelector('button[type="submit"]')).toBeNull();
    expect(text()).toContain("not change it");
  });
});
