/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StoreNavEntry } from "./store-nav-entry";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

let root: Root | null = null;
let host: HTMLElement | null = null;

function render(props: Partial<React.ComponentProps<typeof StoreNavEntry>> = {}) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(<StoreNavEntry pathname="/dashboard" {...props} />);
  });
  return host;
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.useRealTimers();
});

describe("StoreNavEntry", () => {
  it("links Store to the public store in the same tab", () => {
    const el = render();
    const link = el.querySelector("a") as HTMLAnchorElement;
    expect(link.textContent).toBe("Store");
    expect(link.getAttribute("href")).toBe("/store");
    expect(link.getAttribute("target")).toBeNull();
    expect(link.getAttribute("aria-current")).toBeNull();
  });

  it("is current on /store only, not on /store/admin", () => {
    let el = render({ pathname: "/store" });
    expect(el.querySelector("a")?.getAttribute("aria-current")).toBe("page");
    expect(el.querySelector("a")?.hasAttribute("data-active")).toBe(true);
    act(() => root?.unmount());
    el.remove();

    el = render({ pathname: "/store/admin" });
    expect(el.querySelector("a")?.getAttribute("aria-current")).toBeNull();
    expect(el.querySelector("a")?.hasAttribute("data-active")).toBe(false);
  });

  it("closes the drawer when Store is chosen", async () => {
    const onNavClick = vi.fn();
    const el = render({ onNavClick });
    await click(el.querySelector("a")!);
    expect(onNavClick).toHaveBeenCalledTimes(1);
  });

  it("copies the absolute store link and confirms, then resets", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    const el = render({ clipboard: { writeText } });
    const btn = el.querySelector("[data-store-copy]") as HTMLButtonElement;
    expect(btn.textContent).toContain("Copy store link");

    await click(btn);
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toMatch(/^https:\/\/.+\/store$/);
    expect(btn.textContent).toContain("Link copied");
    expect(el.querySelector("[role='status']")?.textContent).toBe("Store link copied");

    await act(async () => {
      vi.advanceTimersByTime(2600);
    });
    expect(btn.textContent).toContain("Copy store link");
  });

  it("shows the link to select when the clipboard is unavailable", async () => {
    Object.defineProperty(document, "execCommand", { value: () => false, configurable: true });
    const el = render({ clipboard: null });
    await click(el.querySelector("[data-store-copy]")!);

    const field = el.querySelector("input[aria-label='Store link']") as HTMLInputElement;
    expect(field).toBeTruthy();
    expect(field.readOnly).toBe(true);
    expect(field.value).toMatch(/^https:\/\/.+\/store$/);
    expect(el.querySelector("[role='status']")?.textContent).toContain("Select the link");
    expect(el.textContent).not.toContain("Link copied");
  });

  it("never shows raw error text when the clipboard rejects", async () => {
    Object.defineProperty(document, "execCommand", { value: () => false, configurable: true });
    const writeText = vi.fn().mockRejectedValue(new Error("NotAllowedError: secret detail"));
    const el = render({ clipboard: { writeText } });
    await click(el.querySelector("[data-store-copy]")!);
    expect(el.textContent).not.toContain("secret detail");
  });
});
