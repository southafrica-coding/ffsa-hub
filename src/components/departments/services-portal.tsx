"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Masthead, MastheadAction, SectionBar, StatusPill, type Tone } from "@/components/ffsa";
import { audienceLabel, departmentNames } from "@/lib/departments/data";
import type { DepartmentSummary, HubService } from "@/lib/departments/ui-contract";
import { cn } from "@/lib/utils/cn";
import { rangeLabel, statusLabel } from "@/components/departments/people-manager/format";
import { pmPaths } from "@/components/departments/people-manager/client";
import type { LeaveStatus } from "@/components/departments/people-manager/types";
import {
  leaveTypeLabel,
  pickRecentLeaveRequests,
  todayInSa,
  type LeaveRequestRow,
} from "@/components/departments/people-manager/leave-list";
import { HUB_CONTEXT_LABEL, isMyDepartment, primaryLeaveDepartment } from "./department-helpers";
import {
  categorizeService,
  categoryLabelFor,
  filterServices,
  owningDepartmentName,
  owningDepartmentSlug,
  partitionServicesByAccess,
  SERVICE_CATEGORIES,
  type ServiceCategoryKey,
} from "./service-helpers";

interface MyRequestItem {
  id: string;
  title: string;
  meta: string;
  status: string;
  href: string;
  startDate: string;
}

function requestTone(status: string): Tone {
  if (status === "approved" || status === "done" || status === "completed") return "good";
  if (status === "pending" || status === "triage" || status === "in_progress") return "warn";
  if (status === "declined" || status === "rejected") return "bad";
  return "quiet";
}

function friendlyStatus(status: string): string {
  if (status === "pending" || status === "approved" || status === "declined" || status === "cancelled") {
    return statusLabel(status as LeaveStatus);
  }
  const words = status.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

async function readJson(url: string, signal: AbortSignal): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (Array.isArray(data)) return { requests: data };
    return data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function ServicesPortal({
  services,
  departments,
  departmentsLoadFailed,
}: {
  services: HubService[];
  departments: DepartmentSummary[];
  departmentsLoadFailed?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<ServiceCategoryKey>("all");
  const [departmentFilter, setDepartmentFilter] = useState<string>("all");
  const [requests, setRequests] = useState<MyRequestItem[]>([]);
  const [requestsLoaded, setRequestsLoaded] = useState(false);

  const names = useMemo(() => departmentNames(departments), [departments]);
  const leaveDept = useMemo(() => primaryLeaveDepartment(departments), [departments]);
  const myDeptKey = useMemo(
    () => departments.filter((d) => isMyDepartment(d) && !d.budgetOnly).map((d) => d.slug).join(","),
    [departments]
  );

  useEffect(() => {
    const ac = new AbortController();

    async function loadMyRequests() {
      const items: MyRequestItem[] = [];

      // Unified "my requests" endpoint is built by Backend in parallel; fail open until it exists.
      const unified = await readJson("/api/services/my-requests", ac.signal);
      if (Array.isArray(unified?.requests)) {
        for (const row of (unified.requests as Record<string, unknown>[]).slice(0, 6)) {
          if (row && typeof row.id === "string") {
            items.push({
              id: "svc-" + row.id,
              title: typeof row.title === "string" ? row.title : "Service request",
              meta: typeof row.department_name === "string" ? row.department_name : "Service request",
              status: typeof row.status === "string" ? row.status : "pending",
              href:
                typeof row.href === "string" && row.href.startsWith("/") && !row.href.startsWith("//")
                  ? row.href
                  : "/services",
              startDate: typeof row.created_at === "string" ? row.created_at.slice(0, 10) : "",
            });
          }
        }
      }

      // Every department the viewer belongs to (members and leaders, never budget-only).
      const slugs = myDeptKey ? myDeptKey.split(",").filter(Boolean) : [];
      const leaveRows: (LeaveRequestRow & { item: MyRequestItem })[] = [];
      const leaveGroups = await Promise.all(
        slugs.map(async (slug) => {
          const data = await readJson(
            "/api/departments/" + encodeURIComponent(slug) + "/people-manager/requests?scope=mine",
            ac.signal
          );
          if (!Array.isArray(data?.requests)) return [];
          const deptName = names.get(slug) ?? slug;
          return (data.requests as LeaveRequestRow[]).map((r) => ({
              ...r,
              item: {
              id: "leave-" + slug + "-" + r.id,
              title: leaveTypeLabel(r) + " request",
              meta: deptName + (r.start_date && r.end_date ? " · " + rangeLabel(r.start_date, r.end_date) : ""),
              status: r.status ?? "pending",
              href: pmPaths(slug).mineFocus(r.id),
              startDate: r.start_date ?? "",
              },
            }));
        })
      );
      for (const group of leaveGroups) leaveRows.push(...group);
      // Filter and sort the full list before cutting it down to the strip.
      for (const row of pickRecentLeaveRequests(leaveRows, todayInSa(), 8)) items.push(row.item);

      // Open requests first, then most recent.
      const rank = (s: string) => (s === "pending" || s === "triage" || s === "in_progress" ? 0 : 1);
      items.sort((a, b) => rank(a.status) - rank(b.status) || b.startDate.localeCompare(a.startDate));

      if (!ac.signal.aborted) {
        setRequests(items.slice(0, 4));
        setRequestsLoaded(true);
      }
    }

    void loadMyRequests();
    return () => ac.abort();
  }, [myDeptKey, names]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<ServiceCategoryKey, number>();
    counts.set("all", services.length);
    for (const s of services) {
      const key = categorizeService(s);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [services]);

  const visibleCategories = useMemo(
    () => SERVICE_CATEGORIES.filter((c) => c.key === "all" || (categoryCounts.get(c.key) ?? 0) > 0),
    [categoryCounts]
  );

  const owningDepartmentOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const service of services) {
      for (const owner of service.owners) {
        if (!seen.has(owner.slug)) seen.set(owner.slug, names.get(owner.slug) ?? owningDepartmentName({ owners: [owner] }, names));
      }
    }
    if (seen.size === 0) {
      const slug = services.map(owningDepartmentSlug).find(Boolean);
      if (slug) seen.set(slug, slug);
    }
    return Array.from(seen.entries())
      .map(([slug, label]) => ({ slug, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [services, names]);

  const filtered = useMemo(
    () => filterServices(services, { query, category, departmentSlug: departmentFilter, departmentNames: names }),
    [services, query, category, departmentFilter, names]
  );

  const partitioned = useMemo(() => partitionServicesByAccess(filtered, departments), [filtered, departments]);
  const hasFilters = query.trim().length > 0 || category !== "all" || departmentFilter !== "all";

  return (
    <div className="min-w-0 pb-10">
      <Masthead
        context={HUB_CONTEXT_LABEL}
        title="Services"
        actions={leaveDept ? <MastheadAction href={pmPaths(leaveDept.slug).request}>Request time off</MastheadAction> : undefined}
      />

      {departmentsLoadFailed ? (
        <div className="border-b border-border bg-bone px-5 py-3 text-sm text-[color:var(--text-secondary)] md:px-8">
          Some department names couldn&apos;t load right now, but your services are still ready to use.
        </div>
      ) : null}

      <section aria-labelledby="my-requests-heading" className="border-b border-border bg-bone">
        <SectionBar
          title="My Requests"
          meta={requestsLoaded ? (requests.length === 0 ? "Nothing open" : requests.length + " recent") : "Checking…"}
        />
        <h2 id="my-requests-heading" className="sr-only">
          My Requests
        </h2>
        <div className="px-5 py-3.5 md:px-8">
          {!requestsLoaded ? (
            <div className="grid gap-2.5 sm:grid-cols-2" aria-hidden="true">
              <div className="h-14 animate-pulse border border-border bg-white" />
              <div className="hidden h-14 animate-pulse border border-border bg-white sm:block" />
            </div>
          ) : requests.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border border-border bg-white px-4 py-3">
              <p className="text-sm text-[color:var(--text-secondary)]">You have no open requests right now.</p>
              {leaveDept ? (
                <Link
                  href={pmPaths(leaveDept.slug).request}
                  className="inline-flex min-h-11 items-center border border-ink bg-white px-3.5 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-ink hover:bg-bone"
                >
                  Request time off
                </Link>
              ) : null}
            </div>
          ) : (
            <div className="grid gap-2.5 md:grid-cols-2">
              {requests.map((item) => (
                <Link
                  key={item.id}
                  href={item.href}
                  className="flex min-h-11 items-center justify-between gap-3 border border-border bg-white px-4 py-3 hover:border-ink"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ink">{item.title}</p>
                    <p className="truncate text-xs text-[color:var(--text-secondary)]">{item.meta}</p>
                  </div>
                  <StatusPill tone={requestTone(item.status)}>{friendlyStatus(item.status)}</StatusPill>
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>

      <div className="border-b border-border bg-white px-5 py-4 md:px-8">
        <p className="mb-3 max-w-prose text-sm text-[color:var(--text-secondary)]">
          Every service is run by a department. The ones your department runs come first.
        </p>
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="flex flex-1 items-center gap-2">
              <label htmlFor="services-search" className="sr-only">
                Search services
              </label>
              <input
                id="services-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="What do you need?"
                className="min-h-11 w-full border border-border bg-white px-3.5 py-2.5 text-sm text-ink placeholder:text-[color:var(--text-muted)] focus:border-ink focus:outline-none"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center border border-border bg-white px-3 text-xs font-medium text-ink hover:border-ink"
                >
                  Clear
                </button>
              ) : null}
            </div>

            {owningDepartmentOptions.length > 1 ? (
              <div className="sm:w-60">
                <label htmlFor="services-department-filter" className="sr-only">
                  Filter by department
                </label>
                <select
                  id="services-department-filter"
                  value={departmentFilter}
                  onChange={(e) => setDepartmentFilter(e.target.value)}
                  className="min-h-11 w-full border border-border bg-white px-3 py-2.5 text-sm text-ink focus:border-ink focus:outline-none"
                >
                  <option value="all">All departments</option>
                  {owningDepartmentOptions.map((dept) => (
                    <option key={dept.slug} value={dept.slug}>
                      {dept.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </div>

          {visibleCategories.length > 1 ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by category">
              {visibleCategories.map((cat) => {
                const active = category === cat.key;
                return (
                  <button
                    key={cat.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCategory(cat.key)}
                    className={cn(
                      "inline-flex min-h-11 items-center border px-3 py-2 text-xs font-medium transition-colors",
                      active ? "border-ink bg-ink text-white" : "border-border bg-white text-ink hover:border-ink"
                    )}
                  >
                    {cat.label} ({categoryCounts.get(cat.key) ?? 0})
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>

      {services.length === 0 ? (
        <div className="px-5 py-10 md:px-8">
          <p className="text-base font-medium text-ink">No services are available for your account yet</p>
          <p className="mt-1 max-w-prose text-sm text-[color:var(--text-secondary)]">
            If you think you should be able to book rooms, vehicles, or use another tool, ask your department leader to check your access.
          </p>
          <Link
            href="/departments"
            className="mt-4 inline-flex min-h-11 items-center border border-ink bg-white px-4 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-ink hover:bg-bone"
          >
            View departments
          </Link>
        </div>
      ) : filtered.length === 0 ? (
        <div className="px-5 py-10 md:px-8">
          <p className="text-base font-medium text-ink">No services match</p>
          <p className="mt-1 max-w-prose text-sm text-[color:var(--text-secondary)]">
            Try a different word, or clear the filters to see every service you can open.
          </p>
          {hasFilters ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setCategory("all");
                setDepartmentFilter("all");
              }}
              className="mt-4 inline-flex min-h-11 items-center border border-ink bg-ink px-4 py-2 text-xs font-semibold uppercase tracking-[0.12em] text-white"
            >
              Clear filters
            </button>
          ) : null}
        </div>
      ) : (
        <div>
          {partitioned.homeDepartment.length > 0 ? (
            <section aria-labelledby="home-dept-services-heading">
              <SectionBar
                title="Your department's services"
                meta={partitioned.homeDepartment.length === 1 ? "1 service" : partitioned.homeDepartment.length + " services"}
              />
              <h2 id="home-dept-services-heading" className="sr-only">
                Your department&apos;s services
              </h2>
              <div className="grid gap-3 px-5 py-4 md:grid-cols-2 md:px-8">
                {partitioned.homeDepartment.map((service) => (
                  <ServiceDirectoryCard key={service.id} service={service} names={names} isHomeDepartment />
                ))}
              </div>
            </section>
          ) : null}

          {partitioned.sharedAndExtra.length > 0 ? (
            <section aria-labelledby="shared-extra-services-heading">
              <SectionBar
                title={partitioned.homeDepartment.length > 0 ? "Shared & extra-access services" : "All services"}
                meta={partitioned.sharedAndExtra.length === 1 ? "1 service" : partitioned.sharedAndExtra.length + " services"}
              />
              <h2 id="shared-extra-services-heading" className="sr-only">
                {partitioned.homeDepartment.length > 0 ? "Shared & extra-access services" : "All services"}
              </h2>
              <div className="grid gap-3 px-5 py-4 md:grid-cols-2 md:px-8">
                {partitioned.sharedAndExtra.map((service) => (
                  <ServiceDirectoryCard key={service.id} service={service} names={names} isHomeDepartment={false} />
                ))}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}

function ServiceDirectoryCard({
  service,
  names,
  isHomeDepartment,
}: {
  service: HubService;
  names: ReadonlyMap<string, string>;
  isHomeDepartment: boolean;
}) {
  const ownerName = owningDepartmentName(service, names);
  const ownerSlug = owningDepartmentSlug(service);
  const extraAccess = !isHomeDepartment && service.audience !== "all_signed_in";

  return (
    <div
      className={cn(
        "flex min-h-11 flex-col justify-between border bg-white p-4 transition-colors",
        isHomeDepartment ? "border-ink" : "border-border hover:border-ink"
      )}
    >
      <div>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <Link href={service.href} className="inline-flex min-h-11 items-center text-base font-semibold text-ink underline-offset-4 hover:underline">
            {service.name}
          </Link>
          <div className="flex flex-wrap items-center gap-1.5 pt-2">
            {extraAccess ? <StatusPill tone="warn">Extra access</StatusPill> : null}
            <StatusPill tone="quiet">{categoryLabelFor(categorizeService(service))}</StatusPill>
          </div>
        </div>
        <p className="mt-1 text-sm text-[color:var(--text-secondary)]">{service.summary}</p>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-xs">
        {ownerSlug && names.has(ownerSlug) ? (
          <Link href={"/departments/" + ownerSlug} className="inline-flex min-h-11 items-center font-medium text-ink underline-offset-4 hover:underline">
            Run by {ownerName}
          </Link>
        ) : (
          <span className="inline-flex min-h-11 items-center font-medium text-ink">Run by {ownerName}</span>
        )}
        <span className="text-[color:var(--text-muted)]">{audienceLabel(service.audience)}</span>
      </div>
    </div>
  );
}
