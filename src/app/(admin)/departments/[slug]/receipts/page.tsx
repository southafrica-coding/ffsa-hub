import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Masthead } from "@/components/ffsa";
import DepartmentReceiptsPanel from "@/components/departments/receipts/department-receipts-panel";
import { loadDepartmentHomeForViewer } from "@/lib/departments";
import { isHulcFieldOnly } from "@/lib/departments/hulc-access";
import { sessionClient, settleViewerResult } from "@/lib/departments/load";
import { requireSignedIn } from "@/lib/departments/session";
import { canReviewReceiptsFromAccess } from "@/lib/prayer-worship/wave4-types";

export const metadata: Metadata = { title: "Receipts · Department" };
export const dynamic = "force-dynamic";

export default async function DepartmentReceiptsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const path = `/departments/${slug}/receipts`;
  const user = await requireSignedIn(path);
  const supabase = await sessionClient();
  const result = await loadDepartmentHomeForViewer(supabase, slug);
  if (result.kind === "redirect") {
    redirect(`/departments/${encodeURIComponent(result.slug)}/receipts`);
  }
  const home = settleViewerResult(result, path);
  if (home.access && isHulcFieldOnly(home.access)) notFound();
  if (!home.access.canSeeDepartmentDetail) notFound();

  const canEditBudget = canReviewReceiptsFromAccess(home.access);

  return (
    <div className="min-w-0 pb-10">
      <Masthead
        context={`${home.department.name} · Base Receipts`}
        title="Receipts"
        actions={
          <Link
            href={`/departments/${encodeURIComponent(home.department.slug)}`}
            className="inline-flex min-h-11 shrink-0 items-center border border-ink bg-bone px-3 py-2 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-ink hover:bg-bone-2"
          >
            Back to department
          </Link>
        }
      />
      <div className="px-5 py-6 md:px-8 md:py-7">
        <DepartmentReceiptsPanel
          slug={home.department.slug}
          departmentName={home.department.name}
          viewerId={user.id}
          canEditBudget={canEditBudget}
        />
      </div>
    </div>
  );
}
