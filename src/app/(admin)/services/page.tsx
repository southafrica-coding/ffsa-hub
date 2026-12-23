import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ServicesPortal } from "@/components/departments/services-portal";
import { DepartmentLoadError, loadCachedDepartmentsIndex, loadCachedServicesForViewer } from "@/lib/departments/load";
import { loginPath } from "@/lib/departments/login-path";
import { getRequestViewer } from "@/lib/viewer-cache";

export const metadata: Metadata = { title: "Services" };
export const dynamic = "force-dynamic";

export default async function ServicesPage() {
  const path = "/services";
  const viewer = await getRequestViewer();
  if (!viewer.user) redirect(loginPath(path));
  if (!viewer.active) return null;
  const [servicesResult, departmentsResult] = await Promise.all([
    loadCachedServicesForViewer(viewer.supabase),
    loadCachedDepartmentsIndex(viewer.supabase),
  ]);
  if (servicesResult.kind === "unauthenticated") redirect(loginPath(path));
  if (servicesResult.kind === "error") {
    throw new DepartmentLoadError(
      servicesResult.error instanceof Error ? servicesResult.error.message : "Department data failed"
    );
  }
  // Forbidden and missing catalogues 404 in the layout. Returning null here
  // keeps this page from calling notFound() under its loading boundary.
  if (servicesResult.kind !== "ok") return null;

  return (
    <ServicesPortal
      services={servicesResult.data}
      departments={departmentsResult.kind === "ok" ? departmentsResult.data : []}
      departmentsLoadFailed={departmentsResult.kind !== "ok"}
    />
  );
}
