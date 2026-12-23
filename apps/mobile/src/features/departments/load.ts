import { ApiError, type ApiFetch } from "@/lib/api";

import { getDepartments, getServices, type DepartmentSummary, type HubService } from "./api";

export type DepartmentsIndex = {
  departments: DepartmentSummary[];
  services: HubService[];
  /** True when both endpoints answered 404: this Hub build doesn't have the API yet. */
  unavailable: boolean;
};

function isMissing(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}

function isAuth(err: unknown): boolean {
  return err instanceof ApiError && (err.kind === "unauthenticated" || err.kind === "deactivated");
}

/** Load departments and services together. One missing list does not hide the other. */
export async function loadDepartmentsIndex(apiFetch: ApiFetch): Promise<DepartmentsIndex> {
  const [departments, services] = await Promise.allSettled([getDepartments(apiFetch), getServices(apiFetch)]);

  if (departments.status === "rejected" && isAuth(departments.reason)) throw departments.reason;
  if (services.status === "rejected" && isAuth(services.reason)) throw services.reason;

  const deptMissing = departments.status === "rejected" && isMissing(departments.reason);
  const svcMissing = services.status === "rejected" && isMissing(services.reason);
  if (deptMissing && svcMissing) return { departments: [], services: [], unavailable: true };

  if (departments.status === "rejected" && !deptMissing) throw departments.reason;
  if (services.status === "rejected" && !svcMissing && departments.status === "rejected") throw services.reason;

  return {
    departments: departments.status === "fulfilled" ? departments.value : [],
    services: services.status === "fulfilled" ? services.value : [],
    unavailable: false,
  };
}
