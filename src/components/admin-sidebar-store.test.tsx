/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminSidebar } from "./admin-sidebar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const nav = vi.hoisted(() => ({ pathname: "/dashboard" }));

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next/image", () => ({
  default: (props: { alt?: string }) => <span role="img" aria-label={props.alt ?? ""} />,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));
vi.mock("@/components/missio/org-switcher-mount", () => ({ OrgSwitcherMount: () => null }));

let root: Root | null = null;
let host: HTMLElement | null = null;

function render(roles: string[], pathname = "/dashboard", permitted?: Set<string>) {
  nav.pathname = pathname;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(<AdminSidebar userRoles={roles} permittedModules={permitted} initials="AB" />);
  });
  return host;
}

function hrefs(el: HTMLElement) {
  return [...el.querySelectorAll("aside a")].map((a) => ({
    href: a.getAttribute("href"),
    label: a.textContent?.trim(),
    active: a.hasAttribute("data-active"),
  }));
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  document.body.innerHTML = "";
});

describe("AdminSidebar Store entry", () => {
  it("shows Store in the main section to a plain staff member, with no admin entry", () => {
    const el = render(["staff"]);
    const links = hrefs(el);
    expect(links.filter((l) => l.href === "/store")).toHaveLength(1);
    expect(links.find((l) => l.href === "/store")?.label).toBe("Store");
    expect(links.some((l) => l.href === "/store/admin")).toBe(false);
    expect(el.querySelectorAll("[data-store-copy]")).toHaveLength(1);
  });

  it("shows both entries, clearly named, to someone with store access", () => {
    const el = render(["staff"], "/dashboard", new Set(["store"]));
    const links = hrefs(el);
    expect(links.find((l) => l.href === "/store")?.label).toBe("Store");
    expect(links.find((l) => l.href === "/store/admin")?.label).toBe("Store admin");
  });

  it("shows both to an admin", () => {
    const labels = hrefs(render(["admin"])).map((l) => l.label);
    expect(labels).toContain("Store");
    expect(labels).toContain("Store admin");
  });

  it("highlights only Store admin on /store/admin", () => {
    const links = hrefs(render(["admin"], "/store/admin"));
    expect(links.find((l) => l.href === "/store")?.active).toBe(false);
    expect(links.find((l) => l.href === "/store/admin")?.active).toBe(true);
  });

  it("highlights only Store on /store", () => {
    const links = hrefs(render(["admin"], "/store"));
    expect(links.find((l) => l.href === "/store")?.active).toBe(true);
    expect(links.find((l) => l.href === "/store/admin")?.active).toBe(false);
  });

  it("is not in the Mine or System areas", () => {
    const el = render(["super_admin"]);
    const mine = [...el.querySelectorAll("button[title='Mine']")][0] as HTMLButtonElement;
    act(() => mine.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(el.querySelector("[data-store-entry]")).toBeNull();
    const sys = [...el.querySelectorAll("button[title='System']")][0] as HTMLButtonElement;
    act(() => sys.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(el.querySelector("[data-store-entry]")).toBeNull();
  });

  it("appears in the phone drawer", () => {
    const el = render(["staff"]);
    const open = document.body.querySelector("button[aria-label='Open menu']") as HTMLButtonElement;
    act(() => open.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const dialog = document.body.querySelector("[role='dialog']")!;
    expect(dialog.querySelector("a[href='/store']")?.textContent).toBe("Store");
    expect(dialog.querySelector("[data-store-copy]")?.textContent).toContain("Copy store link");
    expect(el).toBeTruthy();
  });
});
