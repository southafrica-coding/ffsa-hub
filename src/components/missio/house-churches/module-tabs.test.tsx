/** @vitest-environment happy-dom */
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "./test-render";
import { MissioViewerProvider } from "../viewer";
import type { MissioMe } from "../types-shim";
import { HouseModuleTabs, isFeedbackFormPath, isHouseChurchesListPath, isWeeklyFeedbackPath } from "./module-tabs";

const nav = { pathname: "/missio/house-churches" };
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const me = (roles: string[]) => ({ currentOrg: "missio", orgs: [], rolesByOrg: { missio: roles } }) as unknown as MissioMe;

describe("House churches module tabs", () => {
  const roots: Array<ReturnType<typeof render>["root"]> = [];
  const hosts: HTMLElement[] = [];
  afterEach(() => cleanup(roots, hosts));

  function mount(roles: string[], path: string) {
    nav.pathname = path;
    const view = render(
      <MissioViewerProvider me={me(roles)}>
        <HouseModuleTabs />
      </MissioViewerProvider>
    );
    roots.push(view.root);
    hosts.push(view.host);
    return view.host;
  }

  it("maps list, feedback and form paths", () => {
    expect(isHouseChurchesListPath("/missio/house-churches")).toBe(true);
    expect(isHouseChurchesListPath("/missio/house-churches/feedback")).toBe(false);
    expect(isHouseChurchesListPath("/missio/house-churches/form")).toBe(false);
    expect(isWeeklyFeedbackPath("/missio/house-churches/feedback")).toBe(true);
    expect(isFeedbackFormPath("/missio/house-churches/form")).toBe(true);
  });

  it("shows Feedback form only to pastors, and marks the current tab", () => {
    const pastor = mount(["pastor"], "/missio/house-churches/form");
    const tabs = [...pastor.querySelectorAll("[data-testid=house-module-tabs] a")];
    expect(tabs.map((t) => t.textContent)).toEqual(["Houses", "Weekly feedback", "Feedback form"]);
    expect(tabs[2]?.getAttribute("href")).toBe("/missio/house-churches/form");
    expect(tabs[2]?.getAttribute("aria-current")).toBe("page");
    expect(tabs[0]?.getAttribute("aria-current")).toBeNull();

    const coach = mount(["coach"], "/missio/house-churches/feedback");
    const coachTabs = [...coach.querySelectorAll("[data-testid=house-module-tabs] a")];
    expect(coachTabs.map((t) => t.textContent)).toEqual(["Houses", "Weekly feedback"]);
    expect(coachTabs[1]?.getAttribute("aria-current")).toBe("page");
    expect(coach.querySelector("[data-testid=house-module-tab-form]")).toBeNull();
  });

  it("hides the form tab when there is no viewer yet", () => {
    nav.pathname = "/missio/house-churches";
    const view = render(<HouseModuleTabs />);
    roots.push(view.root);
    hosts.push(view.host);
    expect(view.host.querySelector("[data-testid=house-module-tab-form]")).toBeNull();
    expect(view.host.querySelector("[data-testid=house-module-tab-houses]")?.getAttribute("aria-current")).toBe("page");
  });
});
