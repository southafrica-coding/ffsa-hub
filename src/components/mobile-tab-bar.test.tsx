import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const pathname = vi.hoisted(() => ({ value: "/home" }));
const search = vi.hoisted(() => ({ value: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => pathname.value,
  useSearchParams: () => new URLSearchParams(search.value),
  useRouter: () => ({ push: () => undefined, refresh: () => undefined }),
}));

import { MobileTabBar, activeMobileTabId, mobileTabContext, mobileTabsFor } from "./mobile-tab-bar";

const labels = (tabs: { label: string }[]) => tabs.map((tab) => tab.label);

function renderAt(path: string, props: Parameters<typeof MobileTabBar>[0] = {}) {
  const [base, query = ""] = path.split("?");
  pathname.value = base ?? path;
  search.value = query;
  return renderToStaticMarkup(<MobileTabBar {...props} />);
}

/** aria-current link labels in the rendered bar. */
function currentLabels(html: string): string[] {
  return Array.from(html.matchAll(/<a [^>]*aria-current="page"[^>]*aria-label="([^"]+)"/g)).map((m) => m[1] ?? "");
}

const fullAccess = {
  departments: [
    { slug: "prayer_and_worship", detail: true, budget: true, hulcFieldOnly: false },
    { slug: "media", detail: true, budget: true, hulcFieldOnly: false },
  ],
  prayerScheduler: true,
  financeBudgets: true,
  visas: true,
};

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
    expect(labels(mobileTabsFor({ pathname: "/finance/receipts", access: fullAccess }))).toEqual(["Finance", "Receipts", "Budgets", "Home", "Me"]);
    const html = renderAt("/finance", { access: fullAccess });
    expect(html).toContain('href="/finance/receipts"');
    expect(html).toContain('data-tab-context="finance"');
    expect(labels(mobileTabsFor({ pathname: "/finance", variant: "portal" }))).toEqual(["School", "Finance", "Prayer", "Me"]);
    expect(labels(mobileTabsFor({ pathname: "/my-finance", variant: "portal" }))).toEqual(["Finance", "School", "Prayer", "Me"]);
  });

  it("adapts to Schools and the student school pages", () => {
    expect(labels(mobileTabsFor({ pathname: "/schools", access: fullAccess }))).toEqual(["Schools", "Visas", "Home", "Me"]);
    expect(labels(mobileTabsFor({ pathname: "/my-schools/enr-1", variant: "portal" }))).toEqual(["School", "Finance", "Prayer", "Me"]);
  });

  it("adapts to Prayer", () => {
    expect(labels(mobileTabsFor({ pathname: "/prayer-room", access: fullAccess }))).toEqual(["Prayer", "Schedule", "Home", "Me"]);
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

  describe("B1: tabs respect the viewer's access", () => {
    const hulcFieldOnly = {
      departments: [{ slug: "hulk", detail: false, budget: false, hulcFieldOnly: true }],
    };

    it("gives a field-only HULC volunteer Follow-up, not L10, Overview or People", () => {
      for (const path of ["/departments/hulk/follow-up", "/departments/hulk/follow-up/person-1", "/departments/hulk"]) {
        const tabs = mobileTabsFor({ pathname: path, showDepartments: true, access: hulcFieldOnly });
        expect(labels(tabs)).toEqual(["Follow-up", "Depts", "Me"]);
        expect(tabs.map((tab) => tab.href)).not.toContain("/departments/hulk/l10");
        expect(tabs.map((tab) => tab.href)).not.toContain("/departments/hulk");
        expect(tabs.map((tab) => tab.href)).not.toContain("/departments/hulk?tab=people");
      }
      const html = renderAt("/departments/hulk/follow-up", { showDepartments: true, access: hulcFieldOnly });
      expect(html).not.toContain(">L10<");
      expect(html).not.toContain(">Overview<");
      expect(html).not.toContain(">People<");
      expect(currentLabels(html)).toEqual(["Follow-up"]);
    });

    it("keeps portal field-only HULC viewers off the department tabs too", () => {
      const tabs = mobileTabsFor({ pathname: "/departments/hulk/follow-up", variant: "portal", access: hulcFieldOnly });
      expect(labels(tabs)).toEqual(["Follow-up", "Me"]);
    });

    it("still shows department tabs to HULC staff who can see department detail", () => {
      const tabs = mobileTabsFor({
        pathname: "/departments/hulk",
        access: { departments: [{ slug: "hulk", detail: true, budget: true, hulcFieldOnly: false }] },
      });
      expect(labels(tabs)).toEqual(["Overview", "L10", "People", "Depts", "Me"]);
    });

    it("shows only Budget to a budget-only department viewer", () => {
      const access = { departments: [{ slug: "media", detail: false, budget: true, hulcFieldOnly: false }] };
      const tabs = mobileTabsFor({ pathname: "/departments/media", access });
      expect(labels(tabs)).toEqual(["Budget", "Depts", "Me"]);
      expect(activeMobileTabId(tabs, "/departments/media", "tab=budget")).toBe("dept-budget");
    });

    it("falls back to the default tabs for a department the viewer cannot open", () => {
      const tabs = mobileTabsFor({ pathname: "/departments/media", showDepartments: true, access: { departments: [] } });
      expect(labels(tabs)).toEqual(["Home", "Services", "Departments", "Me"]);
    });

    it("shows Schedule on Prayer Room only for schedulers", () => {
      expect(labels(mobileTabsFor({ pathname: "/prayer-room", access: { prayerScheduler: false } }))).toEqual(["Prayer", "Home", "Me"]);
      expect(labels(mobileTabsFor({ pathname: "/prayer-room" }))).toEqual(["Prayer", "Home", "Me"]);
      expect(labels(mobileTabsFor({ pathname: "/prayer-room/scheduling", access: { prayerScheduler: true } }))).toEqual([
        "Prayer",
        "Schedule",
        "Home",
        "Me",
      ]);
      const html = renderAt("/prayer-room", { access: { prayerScheduler: false } });
      expect(html).not.toContain("/prayer-room/scheduling");
    });

    it("shows Budgets on Finance only for viewers who can open /finance/projects", () => {
      expect(labels(mobileTabsFor({ pathname: "/finance", access: { financeBudgets: false } }))).toEqual([
        "Finance",
        "Receipts",
        "Home",
        "Me",
      ]);
      expect(labels(mobileTabsFor({ pathname: "/finance" }))).not.toContain("Budgets");
      expect(labels(mobileTabsFor({ pathname: "/finance/projects", access: { financeBudgets: true } }))).toContain("Budgets");
    });

    it("shows Visas on Schools only for staff with visa access", () => {
      expect(labels(mobileTabsFor({ pathname: "/schools", access: { visas: false } }))).toEqual(["Schools", "Home", "Me"]);
      expect(labels(mobileTabsFor({ pathname: "/schools" }))).not.toContain("Visas");
      expect(labels(mobileTabsFor({ pathname: "/schools/visas", access: { visas: true } }))).toEqual([
        "Schools",
        "Visas",
        "Home",
        "Me",
      ]);
    });
  });

  describe("B2: active tab on department ?tab= routes", () => {
    const tabs = mobileTabsFor({ pathname: "/departments/prayer_and_worship", showDepartments: true });
    const base = "/departments/prayer_and_worship";

    it("highlights People, not Overview or Depts, on ?tab=people", () => {
      expect(activeMobileTabId(tabs, base, "tab=people")).toBe("dept-people");
      expect(activeMobileTabId(tabs, base + "?tab=people")).toBe("dept-people");
      const html = renderAt(base + "?tab=people", { showDepartments: true });
      expect(currentLabels(html)).toEqual(["People"]);
    });

    it("does not highlight Overview or Depts on ?tab=rocks, ?tab=okrs or ?tab=budget", () => {
      for (const tab of ["rocks", "okrs", "budget"]) {
        expect(activeMobileTabId(tabs, base, "tab=" + tab)).toBeNull();
        const html = renderAt(base + "?tab=" + tab, { showDepartments: true });
        expect(currentLabels(html)).toEqual([]);
      }
    });

    it("highlights Overview on the bare department page and old ?tab=services links", () => {
      expect(activeMobileTabId(tabs, base, "")).toBe("dept-overview");
      expect(activeMobileTabId(tabs, base, "tab=overview")).toBe("dept-overview");
      expect(activeMobileTabId(tabs, base, "tab=services")).toBe("dept-overview");
      expect(currentLabels(renderAt(base, { showDepartments: true }))).toEqual(["Overview"]);
    });

    it("highlights L10 and People on their sub-pages", () => {
      expect(activeMobileTabId(tabs, base + "/l10/team-1", "")).toBe("dept-l10");
      expect(activeMobileTabId(tabs, base + "/people-manager", "")).toBe("dept-people");
    });
  });
});
