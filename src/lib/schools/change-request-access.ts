import type { SupabaseClient } from "@supabase/supabase-js";
import { userCanManageProgram } from "@/lib/auth/check-schools-access";

export type ChangeRequestAccessApplication = {
  user_id?: string | null;
  program_id: string;
  assigned_staff_id?: string | null;
};

/**
 * Who may look up or issue a change request.
 *
 * The applicant themselves is always refused — they can already
 * `userCanReadApplication` via the self SELECT policy.
 *
 * The staff check starts from the same gate as
 * `request-references/route.ts` (`userCanManageProgram`). Assigned staff
 * on that application are also allowed, matching the original send-back
 * brief. Jack can widen or narrow this helper without touching the routes.
 */
export async function userCanRequestApplicationChanges(
  supabase: SupabaseClient,
  userId: string,
  application: ChangeRequestAccessApplication
): Promise<boolean> {
  if (application.user_id && application.user_id === userId) return false;
  if (await userCanManageProgram(supabase, userId, application.program_id)) return true;
  if (application.assigned_staff_id && application.assigned_staff_id === userId) {
    return true;
  }
  return false;
}
