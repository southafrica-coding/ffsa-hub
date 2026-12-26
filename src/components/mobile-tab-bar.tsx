"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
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
}: {
  pathname: string | null | undefined;
  showDepartments?: boolean;
  variant?: "staff" | "portal";
  /** When passed, department tabs only appear for departments in this list. */
  departments?: { id: string; href: string }[];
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
      if (departments && !departments.some((d) => d.id === slug || d.href === "/departments/" + slug || d.href === "/departments/" + encodeURIComponent(slug))) {
        return fallback;
      }
      const base = "/departments/" + encodeURIComponent(slug);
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
        { id: "projects", label: "Budgets", href: "/finance/projects", icon: Target },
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
        { id: "visas", label: "Visas", href: "/schools/visas", icon: ClipboardList },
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
        ...(portal ? [] : [{ id: "schedule", label: "Schedule", href: "/prayer-room/scheduling", icon: CalendarDays }]),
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

/** Picks the single most specific tab that matches the path. */
export function activeMobileTabId(tabs: MobileTab[], pathname: string | null | undefined): string | null {
  const path = pathname ?? "";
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

export function MobileTabBar({
  showDepartments = false,
  variant = "staff",
  departments,
  pathname: pathnameProp,
}: {
  showDepartments?: boolean;
  variant?: "staff" | "portal";
  /** Optional: the viewer's departments. When passed, department tabs only show for these. */
  departments?: { id: string; href: string }[];
  /** Optional fixed path (previews/tests). Defaults to the current route. */
  pathname?: string;
}) {
  const currentPathname = usePathname();
  const pathname = pathnameProp ?? currentPathname;
  const tabs = mobileTabsFor({ pathname, showDepartments, variant, departments });
  const activeId = activeMobileTabId(tabs, pathname);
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
