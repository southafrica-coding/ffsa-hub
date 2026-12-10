import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { canManageComms } from "@/lib/api-auth";
import { requireModuleAccess } from "@/lib/require-permission";

/**
 * Who can do what on interest pages. Backend's admin routes (#861,
 * route-guard.ts) allow canManageComms(supabase, userId) for every call, read
 * and write, so the UI uses the same check: anyone else would get 403.
 * canMessage is the campaigns rule ("Message these people" makes a draft).
 * The API enforces this; the UI only hides what would be refused.
 */
export async function interestAccess() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  await requireModuleAccess(supabase, user.id, "communications");
  const canManage = await canManageComms(supabase, user.id);
  return { supabase, user, canManage, canMessage: canManage };
}
