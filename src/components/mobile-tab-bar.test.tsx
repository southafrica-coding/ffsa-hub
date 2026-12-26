import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ value: "/home" }));
vi.mock("next/navigation", () => ({
  usePathname: () => pathname.value,
  useRouter: () => ({ push: () => undefined, refresh: () => undefined }),
}));

import { MobileTabBar, activeMobileTabId, mobileTabContext, mobileTabsFor } from "./mobile-tab-bar";

const labels = (tabs: { label: string }[]) => tabs.map((tab) => tab.label);

function renderAt(path: string, props: Parameters<typeof MobileTabBar>[0] = {}) {
  pathname.value = path;
  return renderToStaticMarkup(<MobileTabBar {...props} />);
}

describe("context-aware phone bottom tab bar (FL-93)", () => {
  it("detects the section from the path", () => {
    expect(mobileTabContext("/departments/prayer_and_worship/l10")).toEqual({ kind: "department", slug: "prayer_and_worship" });
    expect(mobileTabContext("/departments")).toEqual({ kind: "default" });
    expect(mobileTabContext("/finance/receipts")).toEqual({ kind: "finance" });
    expect(mobileTabContext("/schools/visas")).toEqual({ kind: "schools" });
    expect(mobileTabContext("/my-schools/enr-1")).toEqual({ kind: "my-schools" });
    expect(mobileTabContext("/prayer-room/scheduling")).toEqual({ kind: "prayer" });
    expect(mobileTabContext("/home")).toEqual({ kind: "default" });
  });

  it("shows department tabs inside a department route", () => {
    const tabs = mobileTabsFor({ pathname: "/departments/prayer_and_worship", showDepartments: true });
    expect(labels(tabs)).toEqual(["Overview", "L10", "People", "Depts", "Me"]);
    expect(tabs.map((tab) => tab.href)).toEqual([
      "/departments/prayer_and_worship",
      "/departments/prayer_and_worship/l10",
      "/departments/prayer_and_worship?tab=people",
      "/departments",
      "/profile",
    ]);
    const html = renderAt("/departments/prayer_and_worship/l10/team-1", { showDepartments: true });
    expect(html).toContain('data-tab-context="department"');
    expect(html).toContain(">Overview<");
    expect(html).toContain('href="/departments/prayer_and_worship/l10"');
    expect(html).toMatch(/aria-current="page"[^>]*href="\/departments\/prayer_and_worship\/l10"|href="\/departments\/prayer_and_worship\/l10"[^>]*aria-current="page"/);
  });

  it("marks People current on the People Manager pages", () => {
    const tabs = mobileTabsFor({ pathname: "/departments/prayer_and_worship/people-manager" });
    expect(activeMobileTabId(tabs, "/departments/prayer_and_worship/people-manager")).toBe("dept-people");
    expect(activeMobileTabId(tabs, "/departments/prayer_and_worship")).toBe("dept-overview");
  });

  it("falls back to the default tabs when a departments list is passed without this department", () => {
    const tabs = mobileTabsFor({
      pathname: "/departments/media",
      showDepartments: true,
      departments: [{ id: "prayer_and_worship", href: "/departments/prayer_and_worship" }],
    });
    expect(labels(tabs)).toEqual(["Home", "Services", "Departments", "Me"]);
    const allowed = mobileTabsFor({
      pathname: "/departments/media",
      departments: [{ id: "media", href: "/departments/media" }],
    });
    expect(labels(allowed)).toEqual(["Overview", "L10", "People", "Depts", "Me"]);
  });

  it("adapts to Finance for staff and keeps staff finance tabs away from portal viewers", () => {
    expect(labels(mobileTabsFor({ pathname: "/finance/receipts" }))).toEqual(["Finance", "Receipts", "Budgets", "Home", "Me"]);
    const html = renderAt("/finance");
    expect(html).toContain('href="/finance/receipts"');
    expect(html).toContain('data-tab-context="finance"');
    expect(labels(mobileTabsFor({ pathname: "/finance", variant: "portal" }))).toEqual(["School", "Finance", "Prayer", "Me"]);
    expect(labels(mobileTabsFor({ pathname: "/my-finance", variant: "portal" }))).toEqual(["Finance", "School", "Prayer", "Me"]);
  });

  it("adapts to Schools and the student school pages", () => {
    expect(labels(mobileTabsFor({ pathname: "/schools" }))).toEqual(["Schools", "Visas", "Home", "Me"]);
    expect(labels(mobileTabsFor({ pathname: "/my-schools/enr-1", variant: "portal" }))).toEqual(["School", "Finance", "Prayer", "Me"]);
  });

  it("adapts to Prayer", () => {
    expect(labels(mobileTabsFor({ pathname: "/prayer-room" }))).toEqual(["Prayer", "Schedule", "Home", "Me"]);
    expect(labels(mobileTabsFor({ pathname: "/prayer-room", variant: "portal" }))).toEqual(["Prayer", "Home", "Me"]);
  });

  it("keeps the default tabs on Hub home and general routes, backwards compatible with existing props", () => {
    expect(labels(mobileTabsFor({ pathname: "/home" }))).toEqual(["Home", "Services", "Me"]);
    expect(labels(mobileTabsFor({ pathname: "/home", showDepartments: true }))).toEqual(["Home", "Services", "Departments", "Me"]);
    expect(labels(mobileTabsFor({ pathname: "/profile", variant: "portal" }))).toEqual(["School", "Finance", "Prayer", "Me"]);
    const staff = renderAt("/home");
    expect(staff).toContain('href="/home"');
    expect(staff).not.toContain(">Departments<");
    const portal = renderAt("/my-schools", { variant: "portal" });
    expect(portal).toContain(">School<");
  });

  it("never renders more than five tabs", () => {
    for (const path of ["/departments/media/l10", "/finance", "/schools", "/prayer-room", "/store", "/home", "/my-finance"]) {
      expect(mobileTabsFor({ pathname: path, showDepartments: true }).length).toBeLessThanOrEqual(5);
    }
  });
});
