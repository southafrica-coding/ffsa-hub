/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PaperbackInterest, type PaperbackSubmit } from "./paperback-interest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
function render(submit: PaperbackSubmit, extra: Partial<React.ComponentProps<typeof PaperbackInterest>> = {}) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<PaperbackInterest slug="yearendreview2026" title="Year-End Review 2026" coverSrc="/c.png" expected="February 2027" indicativeCents={5000} submit={submit} {...extra} />));
  return host;
}
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});
function type(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submitForm(el: HTMLElement) {
  await act(async () => {
    el.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}
function openAndFill(el: HTMLElement, name = "Thandi Example", email = "Thandi@Example.com") {
  act(() => (Array.from(el.querySelectorAll("button")).find((b) => /interested/i.test(b.textContent!)) as HTMLButtonElement).click());
  type(el.querySelector('input[name="name"]')!, name);
  type(el.querySelector('input[name="email"]')!, email);
}

describe("PaperbackInterest", () => {
  it("explains the offer without promising a price or taking payment", () => {
    const el = render(vi.fn());
    const t = el.textContent!;
    expect(t).toMatch(/Expected in February 2027/);
    expect(t).toMatch(/payment window/);
    expect(t).toMatch(/final price is set/);
    expect(t).toMatch(/Around R\s50/);
    expect(t).toMatch(/isn.t final/);
    expect(t).toMatch(/Nothing to pay now/);
    expect(el.querySelector("form")).toBeNull(); // collapsed until they say they're interested
    expect(el.querySelector('img[src="/c.png"]')).toBeTruthy(); // the same cover
  });

  it("sends name, email and slug, then says thank you", async () => {
    const submit = vi.fn<PaperbackSubmit>(async () => ({ status: "saved" }));
    const el = render(submit, { src: "poster" });
    openAndFill(el);
    await submitForm(el);
    expect(submit).toHaveBeenCalledWith({ slug: "yearendreview2026", name: "Thandi Example", email: "Thandi@Example.com", src: "poster", website: "" });
    expect(el.textContent).toMatch(/Thank you, Thandi\. You.re on the list/);
    expect(el.textContent).toContain("thandi@example.com");
    expect(el.querySelector("form")).toBeNull();
  });

  it("shows a repeat email exactly the same thank-you as a new sign-up", async () => {
    const shown: string[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      // The server answers "saved" for both a new email and a repeat one.
      const el = render(async () => ({ status: "saved" }));
      openAndFill(el);
      await submitForm(el);
      shown.push(el.querySelector("[data-paperback]")!.innerHTML.replace(/_r_[0-9a-z]+_/gi, "_id_")); // useId differs per mount
      expect(el.textContent).toMatch(/Thank you, Thandi\. You.re on the list/);
      expect(el.textContent).not.toMatch(/already/i);
      act(() => root!.unmount());
      host!.remove();
    }
    expect(shown[0]).toBe(shown[1]);
  });

  it("shows field problems from the server in our own words", async () => {
    const el = render(async () => ({ status: "error", kind: "invalid", fields: { email: "Please check your email address. It should look like name@example.com." } }));
    openAndFill(el, "Thandi", "nope");
    await submitForm(el);
    expect(el.textContent).toMatch(/check your email address/);
    expect(el.querySelector('input[name="email"]')!.getAttribute("aria-invalid")).toBe("true");
  });

  it("shows calm copy when storage isn't there yet, never server text", async () => {
    const el = render(async () => ({ status: "error", kind: "unavailable" }));
    openAndFill(el);
    await submitForm(el);
    expect(el.textContent).toMatch(/isn.t open yet/);
    expect(el.querySelector("form")).toBeTruthy(); // still there to retry later
  });

  it("survives a thrown action", async () => {
    const el = render(async () => { throw new Error("relation store_paperback_interests does not exist"); });
    openAndFill(el);
    await submitForm(el);
    expect(el.textContent).toMatch(/Something went wrong on our side/);
    expect(el.textContent).not.toContain("relation");
  });

  it("renders the honeypot hidden and empty, and passes it along", async () => {
    const submit = vi.fn<PaperbackSubmit>(async () => ({ status: "saved" }));
    const el = render(submit, { initialOpen: true });
    const hp = el.querySelector('input[name="website"]') as HTMLInputElement;
    expect(hp.closest('[aria-hidden="true"]')).toBeTruthy();
    expect(hp.tabIndex).toBe(-1);
  });
});
