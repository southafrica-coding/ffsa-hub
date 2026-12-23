// Every Hub service must be owned by a department (migration 539: at least
// one service_owners row with capability = 'own' and staff_ministry_id set).
// Pure helpers over service_owners rows.

import type { ServiceOwnerRow } from "@/lib/services/seed";

type Grant = Pick<ServiceOwnerRow, "service_key" | "staff_ministry_id" | "capability">;

export interface ServiceOwnership {
  serviceKey: string;
  /** Slugs of departments with an own or manage row, sorted. */
  ownerDepartments: string[];
  /** Slugs of departments with a capability 'own' row, sorted. */
  owningDepartments: string[];
  /** True when at least one department has a capability 'own' row (539). */
  owned: boolean;
}

export function serviceOwnership(
  services: readonly { service_key: string }[],
  grants: readonly Grant[],
  ministries: readonly { id: string; slug: string }[]
): ServiceOwnership[] {
  const slugOf = new Map(ministries.map((m) => [m.id, m.slug]));
  const keys = new Set<string>(services.map((s) => s.service_key));
  for (const g of grants) keys.add(g.service_key);
  return [...keys].sort().map((serviceKey) => {
    const owners = new Set<string>();
    const owning = new Set<string>();
    for (const g of grants) {
      if (g.service_key !== serviceKey) continue;
      if (g.capability !== "own" && g.capability !== "manage") continue;
      if (!g.staff_ministry_id) continue;
      const slug = slugOf.get(g.staff_ministry_id);
      if (!slug) continue;
      owners.add(slug);
      if (g.capability === "own") owning.add(slug);
    }
    const ownerDepartments = [...owners].sort();
    const owningDepartments = [...owning].sort();
    return { serviceKey, ownerDepartments, owningDepartments, owned: owningDepartments.length > 0 };
  });
}

/** Service keys with no owning department (no capability 'own' row with a department, per 539). */
export function unownedServiceKeys(
  services: readonly { service_key: string }[],
  grants: readonly Grant[],
  ministries: readonly { id: string; slug: string }[]
): string[] {
  return serviceOwnership(services, grants, ministries)
    .filter((row) => !row.owned)
    .map((row) => row.serviceKey);
}
