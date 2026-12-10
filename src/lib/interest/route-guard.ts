// Shared guard for the interest-page admin routes: signed in + comms access.
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { canManageComms } from "@/lib/api-auth";
import { supabaseInterestStore, type InterestStore } from "./data";
import type { InterestAdminError } from "./contracts";
import { previewWritesDisabled } from "@/lib/preview-writes";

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

/**
 * Preview deployments share the production database, so preview writes are
 * refused with 403 `preview_writes_disabled`, the same signal and code as
 * the #855 on-ramp confirm (src/app/api/public/onramp/confirm/route.ts) and
 * #536's previewWriteRefusal (src/lib/preview-writes.ts). Checked before any
 * client is created, so nothing is read or written.
 */
export function interestPreviewWriteRefusal(message: string): NextResponse | null {
  if (!previewWritesDisabled()) return null;
  return NextResponse.json(
    { ok: false, error: "preview_writes_disabled", message },
    { status: 403, headers: NO_STORE }
  );
}

export const PREVIEW_PUBLIC_MESSAGE = "This preview deployment cannot save sign-ups.";
export const PREVIEW_ADMIN_MESSAGE = "This preview deployment cannot change interest pages.";
