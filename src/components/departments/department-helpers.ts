import type { DepartmentCluster, DepartmentSummary } from "@/lib/departments/ui-contract";

export const HUB_CONTEXT_LABEL = "Fire & Fragrance SA";

export interface ClusterMeta {
  key: DepartmentCluster;
  label: string;
  subtitle: string;
}

export const CLUSTER_META: Record<DepartmentCluster, ClusterMeta> = {
  leadership: { key: "leadership", label: "Leadership", subtitle: "Direction, oversight, and base-wide alignment" },
  inward: { key: "inward", label: "Campus & Community", subtitle: "Discipleship, pastoral care, and staff life" },
  outward: { key: "outward", label: "Missions & Outreach", subtitle: "Evangelism, outreach teams, and campus ministry" },
  backbone: { key: "backbone", label: "Base Operations", subtitle: "Finance, facilities, fleet, and essential support" },
  alongside: { key: "alongside", label: "Partner Ministries", subtitle: "Shared ministries working alongside the base" },
};

export const CLUSTER_ORDER: readonly DepartmentCluster[] = ["leadership", "inward", "outward", "backbone", "alongside"];

export function plainClusterLabel(cluster: DepartmentCluster | null): string {
  if (!cluster) return "Ministry";
  return CLUSTER_META[cluster]?.label ?? "Ministry";
}

export function plainClusterSubtitle(cluster: DepartmentCluster | null): string {
  const fallback = "Part of Fire & Fragrance South Africa";
  if (!cluster) return fallback;
  return CLUSTER_META[cluster]?.subtitle ?? fallback;
}

export function isMyDepartment(department: Pick<DepartmentSummary, "viewerMembership">): boolean {
  return department.viewerMembership === "leader" || department.viewerMembership === "member";
}

export function viewerRoleBadge(membership: DepartmentSummary["viewerMembership"]): string | null {
  if (membership === "leader") return "Leader";
  if (membership === "member") return "Member";
  return null;
}

export function primaryLeaveDepartment(departments: readonly DepartmentSummary[]): DepartmentSummary | null {
  const mine = departments.filter((d) => isMyDepartment(d) && !d.budgetOnly);
  // Budget-only memberships are never used: those viewers get a 404 on the leave pages.
  return mine[0] ?? null;
}

export interface PartitionedDepartments {
  mine: DepartmentSummary[];
  others: DepartmentSummary[];
  totalMatched: number;
}

/** Filter by search and area, then pin the viewer's own departments first. */
export function filterAndPartitionDepartments(
  departments: readonly DepartmentSummary[],
  options: { query: string; cluster: DepartmentCluster | "all" }
): PartitionedDepartments {
  const q = options.query.trim().toLowerCase();
  const matched = departments.filter((dept) => {
    if (options.cluster !== "all" && dept.cluster !== options.cluster) return false;
    if (!q) return true;
    const clusterText = dept.cluster
      ? (CLUSTER_META[dept.cluster].label + " " + CLUSTER_META[dept.cluster].subtitle).toLowerCase()
      : "";
    return (
      dept.name.toLowerCase().includes(q) ||
      (dept.purpose ?? "").toLowerCase().includes(q) ||
      (dept.parentName ?? "").toLowerCase().includes(q) ||
      clusterText.includes(q)
    );
  });
  const mine = matched.filter(isMyDepartment);
  const others = matched.filter((d) => !isMyDepartment(d));
  return { mine, others, totalMatched: matched.length };
}
