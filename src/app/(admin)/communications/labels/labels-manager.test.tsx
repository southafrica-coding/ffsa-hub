/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LabelsManager, type LabelRow } from "./labels-manager";
import {
  GENERIC_COPY,
  PERMISSION_COPY,
} from "@/app/(admin)/communications/_lib/error-copy";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

const LABELS: LabelRow[] = [
  {
    id: "l1",
    slug: "newsletter",
    name: "Newsletter",
    description: null,
    category: null,
    color: null,
    is_preset: false,
    is_active: true,
  } as LabelRow,
];

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("LabelsManager", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    if (!window.matchMedia) {
      Object.defineProperty(window, "matchMedia", {
        writable: true,
        value: (query: string) => ({
          matches: false,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }),
      });
    }
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  function render(canManage: boolean) {
    act(() => {
      root.render(
        <LabelsManager initialLabels={LABELS} counts={{ l1: 3 }} canManage={canManage} />
      );
    });
  }

  function createButton() {
    return Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Create label"
    );
  }

  async function submitCreate(name: string) {
    const input = host.querySelector<HTMLInputElement>('input[placeholder="Label name"]');
    expect(input).not.toBeNull();
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!;
    await act(async () => {
      setter.call(input, name);
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const form = input!.closest("form")!;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    // let the fetch promise settle
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it("shows the Create label form when the person can manage labels", () => {
    render(true);
    expect(createButton()).toBeDefined();
  });

  it("hides the Create label form without the comms manage permission", () => {
    render(false);
    expect(createButton()).toBeUndefined();
    expect(host.querySelector('input[placeholder="Label name"]')).toBeNull();
    // the list itself still renders
    expect(host.textContent).toContain("Newsletter");
  });

  it("on a 403 from create, shows the permission copy and hides the control", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(403, { error: "Not authorized" }))
    );
    render(true);
    await submitCreate("Volunteers");
    expect(host.textContent).toContain(PERMISSION_COPY);
    expect(host.textContent).not.toContain("Not authorized");
    expect(createButton()).toBeUndefined();
  });

  it("never shows raw server error text on a failed update", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(500, { error: 'duplicate key value violates unique constraint "labels_slug_key"' })
      )
    );
    render(true);
    const hide = Array.from(host.querySelectorAll("button")).find((b) =>
      /^hide$/i.test(b.textContent?.trim() ?? "")
    );
    expect(hide).toBeDefined();
    await act(async () => {
      hide!.click();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(host.textContent).not.toContain("duplicate key");
    expect(host.textContent).toContain(GENERIC_COPY);
  });

  function buttonsNamed(re: RegExp) {
    return Array.from(host.querySelectorAll("button")).filter((b) =>
      re.test(b.textContent?.trim() ?? "")
    );
  }

  it("gives managers Rename, Hide, Delete and the colour control", () => {
    render(true);
    expect(buttonsNamed(/^rename$/i).length).toBeGreaterThan(0);
    expect(buttonsNamed(/^hide$/i).length).toBeGreaterThan(0);
    expect(buttonsNamed(/^delete$/i).length).toBeGreaterThan(0);
    expect(host.querySelectorAll('button[aria-label="Change colour"]').length).toBeGreaterThan(0);
  });

  it("shows labels read-only to viewers: no Rename, Hide, Delete or colour control", () => {
    render(false);
    expect(buttonsNamed(/^rename$/i)).toHaveLength(0);
    expect(buttonsNamed(/^(hide|unhide)$/i)).toHaveLength(0);
    expect(buttonsNamed(/^delete$/i)).toHaveLength(0);
    expect(host.querySelectorAll('button[aria-label="Change colour"]')).toHaveLength(0);
    expect(host.textContent).toContain("Newsletter");
  });
});
