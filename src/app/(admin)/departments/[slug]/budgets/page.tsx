import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Masthead } from "@/components/ffsa";
import BudgetsPanel from "@/components/departments/budgets/budgets-panel";
import DepartmentMoneyNavWithFinance from "@/components/departments/receipts/department-money-nav";
import { loadDepartmentHomeForViewer } from "@/lib/departments";
import { isHulcFieldOnly } from "@/lib/departments/hulc-access";
import { sessionClient, settleViewerResult } from "@/lib/departments/load";
import { requireSignedIn } from "@/lib/departments/session";

export const metadata: Metadata = { title: "Budgets · Department" };
export const dynamic = "force-dynamic";

export default async function DepartmentBudgetsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const path = `/departments/${slug}/budgets`;
  await requireSignedIn(path);
  const supabase = await sessionClient();
  const result = await loadDepartmentHomeForViewer(supabase, slug);
  if (result.kind === "redirect") {
    redirect(`/departments/${encodeURIComponent(result.slug)}/budgets`);
  }
  const home = settleViewerResult(result, path);
  if (home.access && isHulcFieldOnly(home.access)) notFound();
  if (!home.access.canSeeDepartmentDetail) notFound();

  return (
    <div className="min-w-0 pb-10">
      <Masthead context={`${home.department.name} · Ministry Budgets`} title="Budgets" />
      <DepartmentMoneyNavWithFinance slug={home.department.slug} current="budgets" />
      <div className="min-w-0 px-5 py-6 md:px-8 md:py-7">
        <BudgetsPanel slug={home.department.slug} departmentName={home.department.name} />
      </div>
    </div>
  );
}
