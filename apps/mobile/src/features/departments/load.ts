import { ApiError, type ApiFetch } from "@/lib/api";

import {
  getDepartment,
  getDepartments,
  getServices,
  isForbidden,
  isMissingEndpoint,
  type DepartmentHome,
  type DepartmentSummary,
  type HubService,
} from "./api";

export type DepartmentsIndex = {
  departments: DepartmentSummary[];
  services: HubService[];
  /** True when GET /api/departments answered 404: this Hub build doesn't have the API yet. */
  unavailable: boolean;
  /** True when GET /api/services answered 404. Distinct from an empty list. */
  servicesUnavailable: boolean;
  /** True when GET /api/services failed with something other than 404. */
  servicesError: boolean;
};

function isAuth(err: unknown): boolean {
  return err instanceof ApiError && (err.kind === "unauthenticated" || err.kind === "deactivated");
}

/** Load departments and services together. One missing list does not hide the other. */
export async function loadDepartmentsIndex(apiFetch: ApiFetch): Promise<DepartmentsIndex> {
  const [departments, services] = await Promise.allSettled([getDepartments(apiFetch), getServices(apiFetch)]);

  if (departments.status === "rejected" && isAuth(departments.reason)) throw departments.reason;
  if (services.status === "rejected" && isAuth(services.reason)) throw services.reason;

  const deptMissing = departments.status === "rejected" && isMissingEndpoint(departments.reason);
  if (deptMissing) {
    return { departments: [], services: [], unavailable: true, servicesUnavailable: false, servicesError: false };
  }

  if (departments.status === "rejected") throw departments.reason;

  const svcMissing = services.status === "rejected" && isMissingEndpoint(services.reason);
  const svcFailed = services.status === "rejected" && !svcMissing;

  return {
    departments: departments.value,
    services: services.status === "fulfilled" ? services.value : [],
    unavailable: false,
    servicesUnavailable: svcMissing,
    servicesError: svcFailed,
  };
}

/**
 * Load one department. A 404 on the slug is "not found / no access" when the
 * collection itself is live; if the collection 404s, the feature is coming soon.
 */
export async function loadDepartmentHome(apiFetch: ApiFetch, slug: string): Promise<DepartmentHome> {
  try {
    return await getDepartment(apiFetch, slug);
  } catch (err) {
    if (isAuth(err)) throw err;
    if (isForbidden(err)) throw err;
    if (!isMissingEndpoint(err)) throw err;
    try {
      await getDepartments(apiFetch);
    } catch (listErr) {
      if (isAuth(listErr)) throw listErr;
      if (isMissingEndpoint(listErr)) {
        const comingSoon = new Error("coming-soon");
        throw comingSoon;
      }
    }
    throw err;
  }
}
