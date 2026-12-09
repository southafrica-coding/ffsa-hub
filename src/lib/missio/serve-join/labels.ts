import type { OrgCampus } from "@/lib/missio/db-types";

export const CAMPUS_LABEL: Record<OrgCampus, string> = {
  potch: "Missio Potch",
  jhb: "Missio JHB",
};

export function houseChurchLabel(house: { number: number; name: string | null; campus: OrgCampus }): string {
  const base = house.name?.trim() ? `House ${house.number} — ${house.name.trim()}` : `House ${house.number}`;
  return `${base} (${CAMPUS_LABEL[house.campus]})`;
}

export function displayName(first: string, last?: string | null): string {
  return [first.trim(), last?.trim()].filter(Boolean).join(" ");
}

export function splitName(full: string): { firstName: string; lastName?: string } {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "" };
  if (parts.length === 1) return { firstName: parts[0] };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}
