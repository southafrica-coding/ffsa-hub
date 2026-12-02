"use client";

/**
 * Rendered by the signed-in follow-up pages only (home, night, person, team). Renders nothing.
 *
 * On mount it binds this phone's HULC data to the signed-in user (session-binding.ts): another
 * user's leftovers, or a viewer who no longer has HULC access, are cleared (clearHulcData).
 * While the page is open it listens to the Supabase browser auth client: SIGNED_OUT, or a
 * session for someone else, clears too. The listener lives only as long as the page; there is
 * no global listener outside HULC.
 *
 * Sign-out itself is a form POST to /auth/sign-out (outside HULC), a full navigation; the next
 * HULC page load compares the user again, and the listener catches a sign-out in another tab.
 */
import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import { clearHulcData } from "./clear-data";
import { HULC_USER_KEY, bindHulcUser, watchHulcAuth, type AuthLike, type ClearFn } from "./session-binding";

export { HULC_USER_KEY };

export interface HulcSessionGuardProps {
  userId: string;
  canUseHulcFollowUp: boolean;
  /** Injected in tests. Defaults to the Hub's browser Supabase client. */
  auth?: AuthLike | null;
  /** Injected in tests. Defaults to window.localStorage. */
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  /** Injected in tests. Defaults to clearHulcData with the browser's pieces. */
  clear?: ClearFn;
}

function browserStorage(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function browserAuth(): AuthLike | null {
  try {
    return createClient().auth as unknown as AuthLike;
  } catch {
    return null;
  }
}

export function HulcSessionGuard({ userId, canUseHulcFollowUp, auth, storage, clear }: HulcSessionGuardProps) {
  useEffect(() => {
    const store = storage === undefined ? browserStorage() : storage;
    const wipe: ClearFn = clear ?? ((args) => clearHulcData(args));
    void bindHulcUser({ userId, canUseHulcFollowUp, storage: store, clear: wipe });
    if (!canUseHulcFollowUp) return;
    const client = auth === undefined ? browserAuth() : auth;
    if (!client) return;
    return watchHulcAuth({ auth: client, storage: store, clear: wipe });
  }, [userId, canUseHulcFollowUp, auth, storage, clear]);
  return null;
}
