import Link from "next/link";
import { Masthead, SectionBar } from "@/components/ffsa";
import { storeAdminGuard } from "../guard";
import { ShippingFeeForm } from "./shipping-fee-form";

export const dynamic = "force-dynamic";

// /store/admin/shipping — the flat shipping fee. store.view staff can see it;
// only store.manage can change it (the write API refuses the rest too).
export default async function StoreShippingPage() {
  const { canManage } = await storeAdminGuard();
  return (
    <div className="ffsa-screen">
      <Masthead
        context="Media · Store"
        title="Shipping"
        actions={
          <Link href="/store/admin" className="inline-flex min-h-11 items-center border border-ink bg-bone px-3 py-2 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-ink hover:bg-bone-2">
            Store admin
          </Link>
        }
      />
      <SectionBar title="Flat fee" meta="PER ORDER" />
      <ShippingFeeForm canManage={canManage} />
    </div>
  );
}
