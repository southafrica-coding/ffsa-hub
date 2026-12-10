import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { canManageComms } from "@/lib/api-auth";
import { requireModuleAccess } from "@/lib/require-permission";

/**
 * Who can do what on interest pages, matching the contract's RLS (§5):
 * manage = admin / comms_admin / communications.manage_labels;
 * message = may create draft emails (the campaigns rule).
 * The API and RLS enforce this; the UI only hides what would be refused.
 */
export async function interestAccess() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  await requireModuleAccess(supabase, user.id, "communications");
  const [canManage, canMessage] = await Promise.all([
    canManageComms(supabase, user.id, ["communications.manage_labels"]),
    canManageComms(supabase, user.id),
  ]);
  return { supabase, user, canManage, canMessage };
}
