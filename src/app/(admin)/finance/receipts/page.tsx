import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Masthead } from "@/components/ffsa";
import FinanceControlCenter from "@/components/finance/receipts-control-center/finance-control-center";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Receipts · Finance" };
export const dynamic = "force-dynamic";

export default async function FinanceReceiptsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return (
    <div className="min-w-0 pb-10">
      <Masthead context="Finance · Base Receipts" title="Receipts Control Center" />
      <div className="min-w-0 px-5 py-6 md:px-8 md:py-7">
        <FinanceControlCenter viewerId={user.id} />
      </div>
    </div>
  );
}
