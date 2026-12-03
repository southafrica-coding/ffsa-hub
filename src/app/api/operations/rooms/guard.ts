import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { isOpsHospitality } from "@/lib/operations/access";
import { displayName } from "@/lib/operations/change";
import { getUserBrief } from "@/services/operations";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Signed in, and the operations team or Hospitality (465); else the response to return. */
export async function hospitalityGuard() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "Not authenticated" }, { status: 401 }) } as const;
  if (!(await isOpsHospitality(supabase, user.id))) {
    return { error: NextResponse.json({ error: "Operations or Hospitality only" }, { status: 403 }) } as const;
  }
  const { data: me } = await getUserBrief(supabase, user.id);
  return { supabase, user, name: displayName(me) } as const;
}
