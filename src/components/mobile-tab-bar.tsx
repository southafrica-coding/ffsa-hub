"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import {
  BookOpen,
  Building2,
  CalendarDays,
  ClipboardList,
  GraduationCap,
  Heart,
  Home,
  LayoutDashboard,
  LayoutGrid,
  Receipt,
  Target,
  User,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { PORTAL_SHELL_LINKS } from "@/components/shell-nav";
import { cn } from "@/lib/utils/cn";

export interface MobileTab {
  id: string;
  label: string;
  href: string;
  icon: LucideIcon;
  /** Extra path prefixes that also mark this tab as current. */
  match?: string[];
}

const TABS: MobileTab[] = [
  { id: "home", label: "Home", href: "/home", icon: LayoutDashboard },
  { id: "services", label: "Services", href: "/services", icon: LayoutGrid },
  { id: "departments", label: "Departments", href: "/departments", icon: Building2 },
  { id: "me", label: "Me", href: "/profile", icon: User },
];

const PORTAL_TABS: MobileTab[] = PORTAL_SHELL_LINKS;

const ME_TAB: MobileTab = { id: "me", label: "Me", href: "/profile", icon: User };

/** What one department lets this viewer open. */
export interface MobileDepartmentAccess {
  slug: string;
  /** canSeeDepartmentDetail: Overview, People and L10 are open. */
  detail: boolean;
  /** canSeeBudget. */
  budget: boolean;
  /** HULC field-only viewer (core team, host, helper): only Follow-up is open. */
  hulcFieldOnly: boolean;
}

/**
 * The viewer's access, passed down from the shell. Section tabs whose page
 * would refuse the viewer (Schedule, Budgets, Visas) only show when the
 * matching flag is true, so a missing flag hides the tab.
 */
export interface MobileTabAccess {
  departments?: MobileDepartmentAccess[];
  /** canManagePrayerSets: may open /prayer-room/scheduling. */
  prayerScheduler?: boolean;
  /** Full finance, project edit, or Xero read: may open /finance/projects. */
  financeBudgets?: boolean;
  /** getVisaAccess().open: may open /schools/visas. */
  visas?: boolean;
}

/** HULC Follow-up, the only HULC page a field-only viewer can open. */
const HULC_FOLLOW_UP = "/departments/hulk/follow-up";

export type MobileTabContext =
  | { kind: "department"; slug: string }
  | { kind: "finance" }
  | { kind: "my-finance" }
  | { kind: "schools" }
  | { kind: "my-schools" }
  | { kind: "prayer" }
  | { kind: "store" }
  | { kind: "default" };

/** Which Hub section a phone path belongs to. */
export function mobileTabContext(pathname: string | null | undefined): MobileTabContext {
  const path = (pathname ?? "").split("?")[0] ?? "";
  const dept = /^\/departments\/([^/?#]+)/.exec(path);
  if (dept && dept[1]) {
    let slug = dept[1];
    try {
      slug = decodeURIComponent(slug);
    } catch {
      // keep the raw segment
    }
    return { kind: "department", slug };
  }
  const inSection = (prefix: string) => path === prefix || path.startsWith(prefix + "/");
  if (inSection("/finance")) return { kind: "finance" };
  if (inSection("/my-finance")) return { kind: "my-finance" };
  if (inSection("/schools")) return { kind: "schools" };
  if (inSection("/my-schools")) return { kind: "my-schools" };
  if (inSection("/prayer-room") || inSection("/prayer")) return { kind: "prayer" };
  if (inSection("/store")) return { kind: "store" };
  return { kind: "default" };
}

/**
 * Phone bottom tabs for the current section. The default (Hub home and other
 * general routes) keeps the existing staff or portal tabs unchanged.
 */
export function mobileTabsFor({
  pathname,
  showDepartments = false,
  variant = "staff",
  departments,
  access,
}: {
  pathname: string | null | undefined;
  showDepartments?: boolean;
  variant?: "staff" | "portal";
  /** When passed, department tabs only appear for departments in this list. */
  departments?: { id: string; href: string }[];
  /** The viewer's access. Without it, gated section tabs stay hidden. */
  access?: MobileTabAccess;
}): MobileTab[] {
  const portal = variant === "portal";
  const homeTab: MobileTab = portal
    ? { id: "home", label: "Home", href: "/my-schools", icon: Home }
    : { id: "home", label: "Home", href: "/home", icon: Home };
  const fallback = portal ? PORTAL_TABS : TABS.filter((tab) => tab.id !== "departments" || showDepartments);
  const context = mobileTabContext(pathname);

  switch (context.kind) {
    case "department": {
      const slug = context.slug;
      const base = "/departments/" + encodeURIComponent(slug);
      if (access?.departments) {
        const mine = access.departments.find((d) => d.slug === slug);
        // Not one of the viewer's departments, or nothing in it is open to them.
        if (!mine) return fallback;
        if (mine.hulcFieldOnly) {
          return [
            { id: "dept-follow-up", label: "Follow-up", href: HULC_FOLLOW_UP, icon: ClipboardList, match: [base + "/follow-up"] },
            ...(showDepartments ? [{ id: "departments", label: "Depts", href: "/departments", icon: LayoutGrid }] : []),
            ME_TAB,
          ];
        }
        if (!mine.detail) {
          if (!mine.budget) return fallback;
          // Budget-only viewer: the department page shows only the Budget tab.
          return [
            { id: "dept-budget", label: "Budget", href: base + "?tab=budget", icon: Wallet },
            { id: "departments", label: "Depts", href: "/departments", icon: LayoutGrid },
            ME_TAB,
          ];
        }
      }
      if (departments && !departments.some((d) => d.id === slug || d.href === "/departments/" + slug || d.href === "/departments/" + encodeURIComponent(slug))) {
        return fallback;
      }
      return [
        { id: "dept-overview", label: "Overview", href: base, icon: Building2 },
        { id: "dept-l10", label: "L10", href: base + "/l10", icon: CalendarDays, match: [base + "/l10"] },
        { id: "dept-people", label: "People", href: base + "?tab=people", icon: Users, match: [base + "/people-manager"] },
        { id: "departments", label: "Depts", href: "/departments", icon: LayoutGrid },
        ME_TAB,
      ];
    }
    case "finance":
      if (portal) return fallback;
      return [
        { id: "finance", label: "Finance", href: "/finance", icon: Wallet },
        { id: "receipts", label: "Receipts", href: "/finance/receipts", icon: Receipt },
        ...(access?.financeBudgets ? [{ id: "projects", label: "Budgets", href: "/finance/projects", icon: Target }] : []),
        homeTab,
        ME_TAB,
      ];
    case "my-finance":
      return [
        { id: "my-finance", label: "Finance", href: "/my-finance", icon: Wallet },
        { id: "school", label: "School", href: "/my-schools", icon: GraduationCap },
        { id: "prayer", label: "Prayer", href: "/prayer-room", icon: Heart },
        ME_TAB,
      ];
    case "schools":
      if (portal) return fallback;
      return [
        { id: "schools", label: "Schools", href: "/schools", icon: GraduationCap },
        ...(access?.visas ? [{ id: "visas", label: "Visas", href: "/schools/visas", icon: ClipboardList }] : []),
        homeTab,
        ME_TAB,
      ];
    case "my-schools":
      return [
        { id: "school", label: "School", href: "/my-schools", icon: GraduationCap },
        { id: "finance", label: "Finance", href: "/my-finance", icon: Wallet },
        { id: "prayer", label: "Prayer", href: "/prayer-room", icon: Heart },
        ME_TAB,
      ];
    case "prayer":
      return [
        { id: "prayer", label: "Prayer", href: "/prayer-room", icon: Heart, match: ["/prayer"] },
        ...(portal || !access?.prayerScheduler ? [] : [{ id: "schedule", label: "Schedule", href: "/prayer-room/scheduling", icon: CalendarDays }]),
        homeTab,
        ME_TAB,
      ];
    case "store":
      if (portal) return fallback;
      return [
        { id: "store", label: "Store", href: "/store", icon: BookOpen },
        { id: "store-admin", label: "Orders", href: "/store/admin", icon: ClipboardList },
        homeTab,
        ME_TAB,
      ];
    default:
      return fallback;
  }
}

function pathOf(href: string): string {
  return href.split("?")[0] ?? href;
}

function queryOf(href: string): string {
  const at = href.indexOf("?");
  return at === -1 ? "" : href.slice(at + 1);
}

function tabParam(query: string | null | undefined): string | null {
  if (!query) return null;
  return new URLSearchParams(query.startsWith("?") ? query.slice(1) : query).get("tab");
}

/**
 * Picks the single most specific tab that matches the path. `search` is the
 * query string (usePathname drops it), so department ?tab= pages highlight
 * the matching tab.
 */
export function activeMobileTabId(
  tabs: MobileTab[],
  pathname: string | null | undefined,
  search?: string | null
): string | null {
  const raw = pathname ?? "";
  const path = pathOf(raw);
  const query = queryOf(raw) || (search ?? "");
  const context = mobileTabContext(path);

  if (context.kind === "department") {
    const base = "/departments/" + encodeURIComponent(context.slug);
    const has = (id: string) => tabs.some((tab) => tab.id === id);
    const under = (prefix: string) => path === prefix || path.startsWith(prefix + "/");
    if (under(base + "/follow-up")) return has("dept-follow-up") ? "dept-follow-up" : null;
    if (under(base + "/l10")) return has("dept-l10") ? "dept-l10" : null;
    if (under(base + "/people-manager")) return has("dept-people") ? "dept-people" : null;
    if (path === base) {
      const tab = tabParam(query);
      if (tab === "people") return has("dept-people") ? "dept-people" : null;
      if (tab === "budget") {
        if (has("dept-budget")) return "dept-budget";
        return null;
      }
      if (tab === "rocks" || tab === "okrs") return null;
      if (tab === null || tab === "overview" || tab === "services") return has("dept-overview") ? "dept-overview" : null;
      return null;
    }
    // Other department sub-pages (songwriting, LMS, ...): no department tab is current.
    return null;
  }

  let best: { id: string; length: number } | null = null;
  for (const tab of tabs) {
    const candidates = [pathOf(tab.href), ...(tab.match ?? [])];
    for (const candidate of candidates) {
      const hit = path === candidate || path.startsWith(candidate + "/");
      if (hit && (!best || candidate.length > best.length)) best = { id: tab.id, length: candidate.length };
    }
  }
  return best?.id ?? null;
}

interface MobileTabBarProps {
  showDepartments?: boolean;
  variant?: "staff" | "portal";
  /** Optional: the viewer's departments. When passed, department tabs only show for these. */
  departments?: { id: string; href: string }[];
  /** Optional fixed path (previews/tests). Defaults to the current route. */
  pathname?: string;
  /** Optional fixed query string (previews/tests). Defaults to the current query. */
  search?: string;
  /** The viewer's access, from the shell. Gated tabs stay hidden without it. */
  access?: MobileTabAccess;
}

/**
 * Reads the query string so ?tab= department pages highlight the right tab.
 * Sits inside <Suspense> because useSearchParams needs a boundary when a page
 * is prerendered.
 */
function MobileTabBarWithSearch(props: MobileTabBarProps) {
  const params = useSearchParams();
  return <MobileTabBarView {...props} search={props.search ?? params?.toString() ?? ""} />;
}

export function MobileTabBar(props: MobileTabBarProps) {
  return (
    <Suspense fallback={<MobileTabBarView {...props} search={props.search ?? ""} />}>
      <MobileTabBarWithSearch {...props} />
    </Suspense>
  );
}

function MobileTabBarView({
  showDepartments = false,
  variant = "staff",
  departments,
  pathname: pathnameProp,
  search = "",
  access,
}: MobileTabBarProps) {
  const currentPathname = usePathname();
  const pathname = pathnameProp ?? currentPathname;
  const tabs = mobileTabsFor({ pathname, showDepartments, variant, departments, access });
  const activeId = activeMobileTabId(tabs, pathname, search);

  const columns =
    tabs.length === 5 ? "grid-cols-5" : tabs.length === 4 ? "grid-cols-4" : tabs.length === 2 ? "grid-cols-2" : "grid-cols-3";

  return (
    <nav
      aria-label="Primary"
      data-shell-tabbar
      data-tab-context={mobileTabContext(pathname).kind}
      className={cn(
        // theme-light: the tab bar is black in both modes.
        "theme-light fixed inset-x-0 bottom-0 z-50 grid border-t border-white/15 bg-brand-black md:hidden",
        columns
      )}
      style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
    >
      {tabs.map((tab) => {
        const active = tab.id === activeId;
        const Icon = tab.icon;
        return (
          <Link
            key={tab.id}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            aria-label={tab.label}
            className="flex min-h-12 min-w-0 flex-col items-center justify-center gap-1 px-0.5 py-2"
          >
            <span className={cn("h-0.5 w-6", active ? "bg-yellow" : "bg-transparent")} aria-hidden />
            <Icon
              className={cn("h-5 w-5 shrink-0", active ? "text-bg" : "text-[color:var(--bone)]")}
              aria-hidden
            />
            <span
              className={cn(
                "max-w-full truncate whitespace-nowrap text-[11px] leading-4",
                active ? "text-bg" : "text-[color:var(--bone)]"
              )}
            >
              {tab.label}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
