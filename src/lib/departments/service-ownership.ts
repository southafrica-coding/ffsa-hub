// Every Hub service must be owned or managed by a department.
// Pure helpers over service_owners rows.

import type { ServiceOwnerRow } from "@/lib/services/seed";

type Grant = Pick<ServiceOwnerRow, "service_key" | "staff_ministry_id" | "capability">;

export interface ServiceOwnership {
  serviceKey: string;
  /** Slugs of departments with an own or manage row, sorted. */
  ownerDepartments: string[];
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
    for (const g of grants) {
      if (g.service_key !== serviceKey) continue;
      if (g.capability !== "own" && g.capability !== "manage") continue;
      if (!g.staff_ministry_id) continue;
      const slug = slugOf.get(g.staff_ministry_id);
      if (slug) owners.add(slug);
    }
    const ownerDepartments = [...owners].sort();
    return { serviceKey, ownerDepartments, owned: ownerDepartments.length > 0 };
  });
}

/** Service keys with no owning or managing department. */
export function unownedServiceKeys(
  services: readonly { service_key: string }[],
  grants: readonly Grant[],
  ministries: readonly { id: string; slug: string }[]
): string[] {
  return serviceOwnership(services, grants, ministries)
    .filter((row) => !row.owned)
    .map((row) => row.serviceKey);
}
