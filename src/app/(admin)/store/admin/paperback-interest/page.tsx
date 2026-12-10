import { listPaperbackInterests } from "@/lib/store/paperback-interest";
import { storeAdminGuard } from "../guard";
import { PaperbackInterestView } from "./paperback-view";

export const dynamic = "force-dynamic";

// /store/admin/paperback-interest: who asked for the printed paperback.
// Read-only. Same gate as every Store admin page (storeAdminGuard); the
// list is read with the signed-in staff member's own client so RLS decides
// too. Nothing is sent from here.
export default async function PaperbackInterestPage() {
  const { supabase } = await storeAdminGuard();
  return <PaperbackInterestView res={await listPaperbackInterests(supabase)} />;
}
