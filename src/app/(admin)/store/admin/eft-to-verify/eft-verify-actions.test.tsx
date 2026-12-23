/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, replace: vi.fn(), push: vi.fn() }) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { EftVerifyActions } from "./eft-verify-actions";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement;
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));

function render(props: { canConfirm?: boolean } = {}) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<EftVerifyActions orderId="ord-1" reference="ST-TEST01" amount="R150.00" buyerName="Example Buyer" hasProof canConfirm={props.canConfirm} />));
}
const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label) as HTMLButtonElement | undefined;
async function click(el: HTMLElement | undefined) {
  expect(el).toBeTruthy();
  await act(async () => el!.click());
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  refresh.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  vi.unstubAllGlobals();
});

describe("EftVerifyActions", () => {
  it("shows the proof link, Confirm received and Revoke; nothing is sent until confirmed", () => {
    render();
    expect(host.querySelector("a")?.getAttribute("href")).toBe("/api/store/admin/orders/ord-1/eft-proof");
    expect(button("Confirm received")).toBeTruthy();
    expect(button("Revoke")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("Revoke asks first; Keep it goes back without a request", async () => {
    render();
    await click(button("Revoke"));
    expect(host.textContent).toContain("Revoke ST-TEST01?");
    expect(host.textContent).toContain("Example Buyer loses what they bought");
    expect(host.textContent).toContain("Put merch back yourself");
    expect(host.textContent).toContain("before anyone marks this paid again");
    await click(button("Keep it"));
    expect(button("Revoke")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("Yes, revoke posts to the revoke route and refreshes", async () => {
    render();
    await click(button("Revoke"));
    await click(button("Yes, revoke"));
    expect(fetchMock).toHaveBeenCalledWith("/api/store/admin/orders/ord-1/eft-verify/revoke", { method: "POST" });
    expect(refresh).toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalled();
  });

  it("Confirm received asks about the amount and reference, then posts to confirm", async () => {
    render();
    await click(button("Confirm received"));
    expect(host.textContent).toContain("Seen R150.00 with reference ST-TEST01 in the bank?");
    await click(button("Yes, it's in"));
    expect(fetchMock).toHaveBeenCalledWith("/api/store/admin/orders/ord-1/eft-verify/confirm", { method: "POST" });
  });

  it("hides Confirm once a revoke has been claimed and not finished", () => {
    render({ canConfirm: false });
    expect(button("Confirm received")).toBeUndefined();
    expect(button("Revoke")).toBeTruthy();
    expect(host.querySelector("a")?.getAttribute("href")).toBe("/api/store/admin/orders/ord-1/eft-proof");
  });

  it("shows the server's error and stays put", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "It's already shipped. Sort this one out by hand." }), { status: 409 }));
    render();
    await click(button("Revoke"));
    await click(button("Yes, revoke"));
    expect(toast.error).toHaveBeenCalledWith("It's already shipped. Sort this one out by hand.");
    expect(refresh).not.toHaveBeenCalled();
    expect(button("Yes, revoke")).toBeTruthy();
  });
});
