// Shared guard for the interest-page admin routes: signed in + comms access.
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { canManageComms } from "@/lib/api-auth";
import { supabaseInterestStore, type InterestStore } from "./data";
import type { InterestAdminError } from "./contracts";

export async function interestAdminGuard(): Promise<
  { error: NextResponse } | { userId: string; store: InterestStore }
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return {
      error: NextResponse.json<InterestAdminError>(
        { error: "unauthenticated", message: "Not authenticated" },
        { status: 401 }
      ),
    };
  }
  if (!(await canManageComms(supabase, user.id))) {
    return {
      error: NextResponse.json<InterestAdminError>(
        { error: "forbidden", message: "Communications access required" },
        { status: 403 }
      ),
    };
  }
  return { userId: user.id, store: supabaseInterestStore(createAdminClient()) };
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

export const NO_STORE = { "Cache-Control": "no-store" };
