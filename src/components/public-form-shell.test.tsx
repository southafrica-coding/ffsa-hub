/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PublicFormShell } from "./public-form-shell";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/image", () => ({
  default: (props: { alt?: string }) => (
    <span role="img" aria-label={props.alt ?? ""} />
  ),
}));

function render(node: ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(node);
  });
  return { host, root };
}

const roots: Root[] = [];
const hosts: HTMLElement[] = [];
afterEach(() => {
  while (roots.length) act(() => roots.pop()?.unmount());
  while (hosts.length) hosts.pop()?.remove();
});

function mount(node: ReactNode) {
  const view = render(node);
  roots.push(view.root);
  hosts.push(view.host);
  return view.host;
}

function cardOf(host: HTMLElement) {
  return host.querySelector('[data-slot="public-form-card"]') as HTMLElement | null;
}

describe("PublicFormShell card overflow", () => {
  it("does not make the FF card a scroll container, so iOS can keep scrolling the page", () => {
    const host = mount(
      <PublicFormShell eyebrow="Pastoral reference" heading="Reference for an applicant">
        <form className="ffsa-public-form">
          <textarea defaultValue="A long answer" />
          <button type="submit">Submit reference</button>
        </form>
      </PublicFormShell>,
    );

    const card = cardOf(host);
    expect(card).toBeTruthy();
    expect(card?.className.split(/\s+/)).toContain("rounded-2xl");
    expect(card?.className).not.toContain("overflow-hidden");
    expect(card?.style.overflow).not.toBe("hidden");
  });

  it("clips only the top accent rail, not the form body, on the FF card", () => {
    const host = mount(
      <PublicFormShell heading="Reference for an applicant">
        <form>
          <input />
        </form>
      </PublicFormShell>,
    );

    const card = cardOf(host)!;
    const rail = card.querySelector('[aria-hidden="true"]') as HTMLElement | null;
    expect(rail).toBeTruthy();
    expect(rail?.className).toContain("overflow-hidden");
    expect(rail?.className).toContain("rounded-t-2xl");
    expect(card.contains(host.querySelector("form"))).toBe(true);
    expect(rail?.contains(host.querySelector("form"))).toBe(false);
  });

  it("keeps SEND and Missio cards free of overflow-hidden as well", () => {
    for (const brand of ["the_send", "missio"] as const) {
      const host = mount(
        <PublicFormShell brand={brand} heading="A form">
          <form>
            <input />
          </form>
        </PublicFormShell>,
      );
      const card = cardOf(host);
      expect(card, brand).toBeTruthy();
      expect(card?.className ?? "", brand).not.toContain("overflow-hidden");
      expect(card?.style.overflow, brand).not.toBe("hidden");
    }
  });
});
