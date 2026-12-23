import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DepartmentsIndex } from "@/components/departments/departments-index";
import { loadCachedDepartmentsIndex, sessionClient, settleViewerResult } from "@/lib/departments/load";
import { requireSignedIn } from "@/lib/departments/session";

export const metadata: Metadata = { title: "Departments" };
export const dynamic = "force-dynamic";

export default async function DepartmentsIndexPage() {
  const path = "/departments";
  await requireSignedIn(path);
  const departments = settleViewerResult(await loadCachedDepartmentsIndex(await sessionClient()), path);
  if (departments.length === 0) notFound();

  return <DepartmentsIndex departments={departments} />;
}
