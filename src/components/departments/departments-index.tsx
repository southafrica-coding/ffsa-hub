"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Masthead, MastheadAction, SectionBar, StatusPill } from "@/components/ffsa";
import type { DepartmentCluster, DepartmentSummary } from "@/lib/departments/ui-contract";
import { cn } from "@/lib/utils/cn";
import {
  CLUSTER_META,
  CLUSTER_ORDER,
  filterAndPartitionDepartments,
  HUB_CONTEXT_LABEL,
  isMyDepartment,
  plainClusterLabel,
  plainClusterSubtitle,
  primaryLeaveDepartment,
  viewerRoleBadge,
} from "./department-helpers";

interface DeptLiveBadge {
  pendingLeave: number;
  l10TeamCount: number;
}

async function readJson(url: string, signal: AbortSignal): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    return data && typeof data === "object" ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function DepartmentsIndex({ departments }: { departments: DepartmentSummary[] }) {
  const [query, setQuery] = useState("");
  const [cluster, setCluster] = useState<DepartmentCluster | "all">("all");
  const [badges, setBadges] = useState<Record<string, DeptLiveBadge>>({});

  const leaveDept = useMemo(() => primaryLeaveDepartment(departments), [departments]);
  const mySlugsKey = useMemo(
    () => departments.filter((d) => isMyDepartment(d) && !d.budgetOnly).map((d) => d.slug).join(","),
    [departments]
  );

  useEffect(() => {
    if (!mySlugsKey) return;
    const ac = new AbortController();
    const slugs = mySlugsKey.split(",").filter(Boolean);
    void Promise.all(
      slugs.map(async (slug): Promise<[string, DeptLiveBadge]> => {
        const base = "/api/departments/" + encodeURIComponent(slug);
        const [pending, teams] = await Promise.all([
          readJson(base + "/people-manager/requests?scope=pending", ac.signal),
          readJson(base + "/l10", ac.signal),
        ]);
        const pendingLeave = Array.isArray(pending?.requests) ? pending.requests.length : 0;
        const l10TeamCount = Array.isArray(teams?.teams) ? teams.teams.length : 0;
        return [slug, { pendingLeave, l10TeamCount }];
      })
    ).then((entries) => {
      if (!ac.signal.aborted) setBadges(Object.fromEntries(entries));
    });
    return () => ac.abort();
  }, [mySlugsKey]);

  const availableClusters = useMemo(() => {
    const present = new Set(departments.map((d) => d.cluster).filter(Boolean));
    return CLUSTER_ORDER.filter((c) => present.has(c));
  }, [departments]);

  const { mine, others, totalMatched } = useMemo(
    () => filterAndPartitionDepartments(departments, { query, cluster }),
    [departments, query, cluster]
  );

  const hasFilters = query.trim().length > 0 || cluster !== "all";

  return (
    <div className="min-w-0">
      <Masthead
        context={HUB_CONTEXT_LABEL}
        title="Departments"
        actions={
          leaveDept ? (
            <MastheadAction href={"/departments/" + leaveDept.slug + "/people-manager/request"}>
              Request time off
            </MastheadAction>
          ) : undefined
        }
      />

      <div className="border-b border-border bg-white px-5 py-4 md:px-8">
        <p className="mb-3 max-w-prose text-sm text-[color:var(--text-secondary)]">
          Your home department comes first. Other departments and any extra access you have stay below.
        </p>
        <div className="flex flex-col gap-3">
          <div className="flex items-center">
            <label htmlFor="departments-search" className="sr-only">
              Search departments
            </label>
            <input
              id="departments-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search departments…"
              className="min-h-11 w-full border border-border bg-white px-3.5 py-2.5 text-sm text-ink placeholder:text-[color:var(--text-muted)] focus:border-ink focus:outline-none"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="ml-2 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center border border-border bg-white px-3 text-xs font-medium text-ink hover:border-ink"
              >
                Clear
              </button>
            ) : null}
          </div>

          {availableClusters.length > 1 ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by area">
              <FilterPill active={cluster === "all"} onClick={() => setCluster("all")}>
                All ({departments.length})
              </FilterPill>
              {availableClusters.map((key) => (
                <FilterPill key={key} active={cluster === key} onClick={() => setCluster(key)}>
                  {CLUSTER_META[key].label}
                </FilterPill>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {totalMatched === 0 ? (
        <div className="px-5 py-10 md:px-8">
          <p className="text-base font-medium text-ink">No departments match your search</p>
          <p className="mt-1 max-w-prose text-sm text-[color:var(--text-secondary)]">
            Try a different word, or clear the filters to see every department you can open.
          </p>
          {hasFilters ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setCluster("all");
              }}
              className="mt-4 inline-flex min-h-11 items-center border border-ink bg-ink px-4 py-2 text-xs font-semibold uppercase tracking-[0.12em] text-white"
            >
              Clear filters
            </button>
          ) : null}
        </div>
      ) : (
        <div className="pb-10">
          {mine.length > 0 ? (
            <section aria-labelledby="my-departments-heading">
              <SectionBar title="My Departments" meta={mine.length === 1 ? "Your home department" : mine.length + " departments"} />
              <h2 id="my-departments-heading" className="sr-only">
                My Departments
              </h2>
              <div className="grid gap-3 px-5 py-4 md:grid-cols-2 md:px-8">
                {mine.map((dept) => (
                  <DepartmentCard key={dept.slug} department={dept} pinned liveBadge={badges[dept.slug]} />
                ))}
              </div>
            </section>
          ) : null}

          {others.length > 0 ? (
            <section aria-labelledby="other-departments-heading">
              <SectionBar
                title={mine.length > 0 ? "Other departments & extra access" : "All departments"}
                meta={others.length === 1 ? "1 department" : others.length + " departments"}
              />
              <h2 id="other-departments-heading" className="sr-only">
                {mine.length > 0 ? "Other departments & extra access" : "All departments"}
              </h2>
              <div className="grid gap-3 px-5 py-4 md:grid-cols-2 md:px-8">
                {others.map((dept) => (
                  <DepartmentCard key={dept.slug} department={dept} />
                ))}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}

function FilterPill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex min-h-11 items-center border px-3 py-2 text-xs font-medium transition-colors",
        active ? "border-ink bg-ink text-white" : "border-border bg-white text-ink hover:border-ink"
      )}
    >
      {children}
    </button>
  );
}

function DepartmentCard({
  department,
  pinned = false,
  liveBadge,
}: {
  department: DepartmentSummary;
  pinned?: boolean;
  liveBadge?: DeptLiveBadge;
}) {
  const roleBadge = viewerRoleBadge(department.viewerMembership);
  const href = "/departments/" + department.slug;

  return (
    <div className={cn("flex flex-col justify-between border bg-white p-4 transition-colors", pinned ? "border-ink" : "border-border hover:border-ink")}>
      <div>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <Link href={href} className="min-h-11 min-w-0 flex-1 py-2 text-base font-semibold text-ink underline-offset-4 hover:underline">
            {department.name}
          </Link>
          <div className="flex flex-wrap items-center gap-1.5 pt-2">
            {roleBadge ? (
              <StatusPill tone={department.viewerMembership === "leader" ? "good" : "quiet"}>{roleBadge}</StatusPill>
            ) : (
              <StatusPill tone="quiet">{department.budgetOnly ? "Budget access" : "View access"}</StatusPill>
            )}
          </div>
        </div>

        <p className="mt-0.5 text-xs font-medium text-[color:var(--text-secondary)]">
          {plainClusterLabel(department.cluster)}
          {department.memberCount != null
            ? " · " + department.memberCount + (department.memberCount === 1 ? " person" : " people")
            : ""}
        </p>

        <p className="mt-2 line-clamp-2 text-sm text-[color:var(--text-secondary)]">
          {department.purpose?.trim() || plainClusterSubtitle(department.cluster)}
        </p>

        {liveBadge && (liveBadge.pendingLeave > 0 || liveBadge.l10TeamCount > 0) ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {liveBadge.pendingLeave > 0 ? (
              <StatusPill tone="warn">
                {liveBadge.pendingLeave} leave {liveBadge.pendingLeave === 1 ? "request" : "requests"} waiting
              </StatusPill>
            ) : null}
            {liveBadge.l10TeamCount > 0 ? (
              <StatusPill tone="good">
                Weekly meetings · {liveBadge.l10TeamCount} {liveBadge.l10TeamCount === 1 ? "team" : "teams"}
              </StatusPill>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <Link
          href={href}
          className="inline-flex min-h-11 items-center border border-ink bg-white px-3.5 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-ink hover:bg-bone"
        >
          Open department
        </Link>
        {pinned && !department.budgetOnly ? (
          <Link
            href={href + "/people-manager/request"}
            className="inline-flex min-h-11 items-center border border-border bg-bone px-3.5 py-2 text-xs font-medium text-ink hover:border-ink"
          >
            Request time off
          </Link>
        ) : null}
      </div>
    </div>
  );
}
