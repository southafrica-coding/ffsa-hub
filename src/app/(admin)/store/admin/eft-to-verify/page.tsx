import { listEftToVerify } from "@/lib/store/eft-verify";
import { storeAdminGuard } from "../guard";
import { EftToVerifyView, type EftVerifyRow } from "./eft-verify-list";

export const dynamic = "force-dynamic";

// EFT orders the Hub settled on the buyer's proof of payment (519). Media
// checks the bank, then confirms or revokes each one.
export default async function EftToVerifyPage() {
  const { supabase, canManage } = await storeAdminGuard();
  const { data, error, unavailable } = await listEftToVerify(supabase);
  return <EftToVerifyView orders={(data ?? []) as EftVerifyRow[]} canManage={canManage} state={unavailable ? "unavailable" : error ? "error" : "ok"} />;
}
