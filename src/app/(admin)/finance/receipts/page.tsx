import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Masthead } from "@/components/ffsa";
import FinanceControlCenter from "@/components/finance/receipts-control-center/finance-control-center";
import { createClient } from "@/lib/supabase/server";
import { loadDepartmentGate } from "@/lib/departments/access";

export const metadata: Metadata = { title: "Receipts · Finance" };
export const dynamic = "force-dynamic";

export default async function FinanceReceiptsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  // Mirrors PATCH /api/departments/[slug]/receipts/[id]/decision: unscoped admin/super_admin,
  // or member_role "leader" of that receipt's department. finance_admin alone does not qualify.
  const gate = await loadDepartmentGate(supabase, user.id);
  const canDecideAllReceipts = gate?.isAdmin === true;
  const decidableDepartmentIds = (gate?.memberships ?? [])
    .filter((m) => m.member_role === "leader")
    .map((m) => m.staff_ministry_id);
  return (
    <div className="min-w-0 pb-10">
      <Masthead context="Finance · Base Receipts" title="Receipts Control Center" />
      <div className="min-w-0 px-5 py-6 md:px-8 md:py-7">
        <FinanceControlCenter viewerId={user.id} canDecideAllReceipts={canDecideAllReceipts} decidableDepartmentIds={decidableDepartmentIds} />
      </div>
    </div>
  );
}
