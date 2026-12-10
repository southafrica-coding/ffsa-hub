/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ href, children, ...p }: { href: string; children?: React.ReactNode }) => <a href={href} {...p}>{children}</a> }));

import { DigitalEditionLink, PrintedEditionNotice, PrintedEditionOffer, PrintedEditionUnavailable } from "./printed-edition";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
function render(node: React.ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}
const words = (el: HTMLElement) => (el.textContent ?? "").replace(/\u00a0/g, " ");
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

describe("PrintedEditionOffer (on the digital page)", () => {
  it("offers the printed book at R 320 and says it can't be shipped or collected until 15 February 2027", () => {
    const el = render(<PrintedEditionOffer href="/store/p/yearendreview2026-print" title="Year-End Review 2026" coverSrc="/c.png" priceCents={32000} />);
    const t = words(el);
    expect(t).toContain("R 320");
    expect(t).toContain("Printed copies can't be shipped or collected until 15 February 2027.");
    expect(t).toContain("Ready 15 February 2027");
    expect(t).toContain("shipping in South Africa for R 60, or collect it free from our offices");
    expect(t).not.toMatch(/collect-only/);
    expect(t).toMatch(/pay now to reserve your copy/);
    expect(el.querySelector("a")?.getAttribute("href")).toBe("/store/p/yearendreview2026-print");
  });

  it("has no form, no email field and no payment-window promise", () => {
    const el = render(<PrintedEditionOffer href="/store/p/x" title="T" coverSrc={null} priceCents={32000} />);
    expect(el.querySelector("form, input")).toBeNull();
    expect(words(el)).not.toMatch(/interested|list|payment window|isn't final/i);
  });
});

describe("PrintedEditionNotice (above the buy buttons and at checkout)", () => {
  it("leads with the date, then shipping for R 60 or free collection at our offices", () => {
    const el = render(<PrintedEditionNotice />);
    expect(el.querySelector("p")?.textContent).toBe("Printed copies can't be shipped or collected until 15 February 2027.");
    expect(words(el)).toContain("At checkout, choose shipping in South Africa for R 60, or collect it free from our offices at the base in Potchefstroom.");
    expect(words(el)).not.toMatch(/collect-only/);
  });

  it("at checkout, keeps the date and leaves the options to the choice below it", () => {
    const el = render(<PrintedEditionNotice showOptions={false} />);
    expect(words(el)).toContain("15 February 2027");
    expect(words(el)).not.toMatch(/R 60|collect-only/);
  });
});

describe("the small pieces", () => {
  it("says it can't be ordered, without an error", () => {
    expect(words(render(<PrintedEditionUnavailable />))).toMatch(/can't be ordered right now/);
  });
  it("links back to the digital edition with its price", () => {
    const el = render(<DigitalEditionLink href="/store/p/yearendreview2026" priceCents={5000} />);
    expect(words(el)).toContain("R 50");
    expect(el.querySelector("a")?.getAttribute("href")).toBe("/store/p/yearendreview2026");
  });
});
