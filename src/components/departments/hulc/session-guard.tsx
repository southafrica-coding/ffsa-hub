"use client";

/**
 * Rendered by the signed-in follow-up pages only (home, night, person, team). Renders nothing.
 *
 * On mount it binds this phone's HULC data to the signed-in user (session-binding.ts), using
 * the server's verified user id: another user's leftovers, or a viewer who no longer has HULC
 * access, are cleared (clearHulcData). While the page is open it listens to the Supabase
 * browser auth client: SIGNED_OUT, or a session for someone else, clears too.
 *
 * Sign-out itself (the form POST to /auth/sign-out) is handled by HulcSignOutWatch, mounted
 * once in the admin layout for every admin page: there is exactly one sign-out listener, and
 * this guard doesn't add another. While mounted the guard registers itself
 * (markSessionGuardMounted) so the watcher's own load check stands aside on HULC pages.
 */
import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import { clearHulcData } from "./clear-data";
import {
  HULC_USER_KEY,
  bindHulcUser,
  markSessionGuardMounted,
  watchHulcAuth,
  type AuthLike,
  type ClearFn,
} from "./session-binding";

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
    const unmark = markSessionGuardMounted();
    const store = storage === undefined ? browserStorage() : storage;
    const wipe: ClearFn = clear ?? ((args) => clearHulcData(args));
    void bindHulcUser({ userId, canUseHulcFollowUp, storage: store, clear: wipe });
    if (!canUseHulcFollowUp) return unmark;
    const client = auth === undefined ? browserAuth() : auth;
    const stopAuth = client ? watchHulcAuth({ auth: client, storage: store, clear: wipe }) : () => undefined;
    return () => {
      unmark();
      stopAuth();
    };
  }, [userId, canUseHulcFollowUp, auth, storage, clear]);
  return null;
}
