import type { DepartmentSummary, HubService } from "@/lib/departments/ui-contract";
import { isMyDepartment } from "./department-helpers";

export type ServiceCategoryKey =
  | "all"
  | "spaces_fleet"
  | "people_leave"
  | "prayer_worship"
  | "operations"
  | "finance"
  | "comms_outreach";

export interface ServiceCategory {
  key: ServiceCategoryKey;
  label: string;
}

export const SERVICE_CATEGORIES: readonly ServiceCategory[] = [
  { key: "all", label: "All services" },
  { key: "spaces_fleet", label: "Spaces & Fleet" },
  { key: "people_leave", label: "People & Leave" },
  { key: "prayer_worship", label: "Prayer & Worship" },
  { key: "operations", label: "Operations" },
  { key: "finance", label: "Finance" },
  { key: "comms_outreach", label: "Comms & Outreach" },
];

/** Whole-word match, so "people" doesn't match inside another word and ids like "bookings" still match "booking". */
function has(haystack: string, words: readonly string[]): boolean {
  return words.some((w) => new RegExp("(^|[^a-z])" + w.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&") + "").test(haystack));
}

export function categorizeService(
  service: Pick<HubService, "id" | "name" | "summary" | "moduleId" | "href">
): Exclude<ServiceCategoryKey, "all"> {
  const haystack = [service.id, service.moduleId, service.name, service.summary, service.href].join(" ").toLowerCase();
  const identity = [service.id, service.moduleId, service.name, service.href].join(" ").toLowerCase();
  // Outreach and follow-up services belong with Comms & Outreach, even when their summary mentions "people".
  if (has(identity, ["evangelism", "outreach", "follow-up", "follow up", "hulc"])) return "comms_outreach";
  if (has(haystack, ["prayer", "worship", "song", "burn"])) return "prayer_worship";
  if (has(haystack, ["leave", "time off", "people manager", "visa", "hr"]) || has(identity, ["people"])) return "people_leave";
  if (has(haystack, ["book", "room", "space", "vehicle", "fleet", "hire", "gear"])) return "spaces_fleet";
  if (has(haystack, ["finance", "budget", "receipt", "expense", "xero", "invoice", "store"])) return "finance";
  if (has(haystack, ["communic", "newsletter", "campaign", "contact", "evangelism", "outreach", "hulc", "follow-up"])) {
    return "comms_outreach";
  }
  return "operations";
}

export function categoryLabelFor(key: Exclude<ServiceCategoryKey, "all">): string {
  return SERVICE_CATEGORIES.find((c) => c.key === key)?.label ?? "Operations";
}

/** Primary owning department slug. Every Hub service belongs to a department. */
export function owningDepartmentSlug(service: Pick<HubService, "owners">): string | null {
  const owner =
    service.owners.find((o) => o.role === "owner") ??
    service.owners.find((o) => o.role === "manager") ??
    service.owners.find((o) => o.role === "moderator") ??
    service.owners[0];
  return owner?.slug ?? null;
}

/** Owning department name. Falls back to a readable form of the slug, never a blank. */
export function owningDepartmentName(
  service: Pick<HubService, "owners">,
  names: ReadonlyMap<string, string>
): string {
  const slug = owningDepartmentSlug(service);
  if (!slug) return "Base-wide service";
  const known = names.get(slug);
  if (known) return known;
  return slug
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export interface PartitionedServices {
  homeDepartment: HubService[];
  sharedAndExtra: HubService[];
}

/** Home-department services first, then shared and extra-access services. */
export function partitionServicesByAccess(
  services: readonly HubService[],
  departments: readonly Pick<DepartmentSummary, "slug" | "viewerMembership">[]
): PartitionedServices {
  const mySlugs = new Set(departments.filter(isMyDepartment).map((d) => d.slug));
  const homeDepartment: HubService[] = [];
  const sharedAndExtra: HubService[] = [];
  for (const service of services) {
    if (mySlugs.size > 0 && service.owners.some((o) => mySlugs.has(o.slug))) homeDepartment.push(service);
    else sharedAndExtra.push(service);
  }
  return { homeDepartment, sharedAndExtra };
}

export function filterServices(
  services: readonly HubService[],
  options: {
    query: string;
    category: ServiceCategoryKey;
    departmentSlug?: string;
    departmentNames?: ReadonlyMap<string, string>;
  }
): HubService[] {
  const q = options.query.trim().toLowerCase();
  const deptFilter = options.departmentSlug && options.departmentSlug !== "all" ? options.departmentSlug : null;
  return services.filter((service) => {
    if (options.category !== "all" && categorizeService(service) !== options.category) return false;
    if (deptFilter && !service.owners.some((o) => o.slug === deptFilter)) return false;
    if (!q) return true;
    const ownerText = service.owners
      .map((o) => options.departmentNames?.get(o.slug) ?? o.slug)
      .join(" ")
      .toLowerCase();
    return (
      service.name.toLowerCase().includes(q) ||
      service.summary.toLowerCase().includes(q) ||
      ownerText.includes(q) ||
      categoryLabelFor(categorizeService(service)).toLowerCase().includes(q)
    );
  });
}
