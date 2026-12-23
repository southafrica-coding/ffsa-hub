import type { DepartmentHome, DepartmentSummary, HubService, Rock } from "./api";
import { strings } from "./strings";

const CLUSTER_ORDER = ["leadership", "inward", "outward", "backbone", "alongside"] as const;

export function isSlug(value: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,80}$/i.test(value);
}

export function sortDepartments(rows: DepartmentSummary[]): DepartmentSummary[] {
  return [...rows].sort((a, b) => {
    const ai = CLUSTER_ORDER.indexOf((a.cluster ?? "") as (typeof CLUSTER_ORDER)[number]);
    const bi = CLUSTER_ORDER.indexOf((b.cluster ?? "") as (typeof CLUSTER_ORDER)[number]);
    const ac = ai === -1 ? CLUSTER_ORDER.length : ai;
    const bc = bi === -1 ? CLUSTER_ORDER.length : bi;
    return ac - bc || a.name.localeCompare(b.name);
  });
}

export function sortServices(rows: HubService[]): HubService[] {
  return [...rows].sort((a, b) => a.name.localeCompare(b.name));
}

/** Goals the department is actually running this quarter. Empty and null both mean "none yet". */
export function activeRocks(home: DepartmentHome): Rock[] {
  return (home.rocks ?? []).filter((r) => r.status !== "done");
}

export function hasNoRocksYet(home: DepartmentHome): boolean {
  return home.rocks === null || home.rocks.length === 0;
}

export function isBudgetOnlyView(home: DepartmentHome): boolean {
  const access = home.access ?? home.department.access;
  if (home.department.budgetOnly) return true;
  return access.canSeeBudget && !access.canSeeDepartmentDetail;
}

export function hasBudgetSummary(home: DepartmentHome): boolean {
  return (home.budget?.links.length ?? 0) > 0;
}

export function rockStatusLabel(status: Rock["status"]): string {
  if (status === "off_track") return strings.detail.offTrack;
  if (status === "done") return strings.detail.done;
  return strings.detail.onTrack;
}

export function departmentShareMessage(home: DepartmentHome): string {
  const d = home.department;
  const lines = [d.name];
  if (d.purpose) lines.push(d.purpose);
  if (isBudgetOnlyView(home)) {
    lines.push(strings.detail.budgetOnlyTitle);
  } else {
    const rocks = home.rocks ?? [];
    if (rocks.length === 0) lines.push(strings.detail.rocksEmptyTitle);
    else lines.push(`${strings.detail.rocks}: ${rocks.map((r) => r.title).join(", ")}`);
  }
  lines.push("FFSA Hub");
  return lines.join("\n");
}

export function listShareMessage(departments: DepartmentSummary[], services: HubService[]): string {
  const lines: string[] = [strings.list.title];
  if (departments.length) lines.push(departments.map((d) => d.name).join(", "));
  if (services.length) lines.push(services.map((s) => s.name).join(", "));
  lines.push("FFSA Hub");
  return lines.join("\n");
}

export function wantsWeeklyMeeting(rest: string[] | undefined): boolean {
  return (rest ?? []).some((part) => part.toLowerCase() === "l10");
}
