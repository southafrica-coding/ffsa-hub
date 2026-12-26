import Link from "next/link";
import type { HubService } from "@/lib/departments/ui-contract";
import { serviceRoleLabel } from "@/lib/departments/data";
import { l10Pages } from "@/components/departments/l10/api";
import { songwritingHref } from "@/components/departments/songwriting/header";
import { pmPaths } from "@/components/departments/people-manager/client";
import { cn } from "@/lib/utils/cn";

export interface ServiceSwitcherItem {
  key: string;
  label: string;
  href: string;
  /** Short plain-English note shown under the label on wider screens. */
  note?: string;
}

/**
 * The services and tools this department runs, for the top service switcher.
 * Replaces the old "Services" tab: the switcher lives in the department header
 * on every department tab, so services are one tap away without a tab of their own.
 */
export function departmentServiceItems({
  slug,
  servicesRun,
  services,
  hasSongwriting,
  hasTrainingLms,
  trainingLmsHref,
  peopleManager,
  hasL10Teams,
}: {
  slug: string;
  servicesRun: { serviceId: string; role: "owner" | "manager" | "moderator" }[] | null | undefined;
  services: HubService[];
  hasSongwriting?: boolean;
  hasTrainingLms?: boolean;
  trainingLmsHref?: string;
  peopleManager?: { canUse: boolean; canManage: boolean };
  hasL10Teams?: boolean;
}): ServiceSwitcherItem[] {
  const items: ServiceSwitcherItem[] = [];
  for (const run of servicesRun ?? []) {
    const service = services.find((item) => item.id === run.serviceId);
    if (!service) continue;
    items.push({ key: "service-" + service.id, label: service.name, href: service.href, note: serviceRoleLabel(run.role) });
  }
  if (hasSongwriting) {
    items.push({
      key: "songwriting",
      label: "Songwriting",
      href: songwritingHref(slug),
      note: "Nations, trainings and the Song Library",
    });
  }
  if (peopleManager?.canUse) {
    const paths = pmPaths(slug);
    items.push({
      key: "people-manager",
      label: "People Manager",
      href: peopleManager.canManage ? paths.home : paths.mine,
      note: "Time off, who's away, and block-outs",
    });
  }
  if (hasTrainingLms && trainingLmsHref) {
    items.push({ key: "training-lms", label: "Classroom & LMS", href: trainingLmsHref, note: "Courses, grading and gradebook" });
  }
  if (hasL10Teams) {
    items.push({ key: "l10", label: "Weekly meetings", href: l10Pages(slug).teams, note: "Short weekly check-in (L10)" });
  }
  return items;
}

/**
 * Top service switcher: a row of chips in the department header.
 * The row scrolls sideways inside itself on a phone, so the page never
 * scrolls sideways. Every chip is at least 44px tall.
 */
export function DepartmentServiceSwitcher({
  departmentName,
  items,
  activeKey,
}: {
  departmentName: string;
  items: ServiceSwitcherItem[];
  activeKey?: string;
}) {
  if (items.length === 0) return null;
  return (
    <nav
      aria-label={"Services run by " + departmentName}
      data-department-service-switcher
      className="min-w-0 border-b border-white/10 bg-brand-black px-5 py-3 md:px-8"
    >
      <p className="mb-2 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-white/70">
        Manage a service
      </p>
      <ul
        className="-mx-5 flex min-w-0 gap-2 overflow-x-auto px-5 pb-1 md:mx-0 md:flex-wrap md:px-0 [scrollbar-width:none]"
        style={{ WebkitOverflowScrolling: "touch" }}
      >
        {items.map((item) => {
          const on = item.key === activeKey;
          return (
            <li key={item.key} className="shrink-0">
              <Link
                href={item.href}
                aria-current={on ? "page" : undefined}
                title={item.note}
                className={cn(
                  "inline-flex min-h-11 items-center whitespace-nowrap border px-3.5 py-2 text-xs font-semibold uppercase tracking-[0.1em] transition-colors",
                  on
                    ? "border-yellow bg-yellow text-brand-black"
                    : "border-white/25 bg-transparent text-white hover:border-yellow hover:text-yellow"
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
