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
 * Sign-out itself is a form POST to /auth/sign-out (outside HULC), whose answer sends
 * Clear-Site-Data for HULC users. As a backup, while a HULC page is open a capture-phase
 * "submit" listener (interceptSignOut) holds that form back for one last outbox flush (at most
 * 3 seconds) and clearHulcData, then submits the same form. The auth listener above still
 * catches a sign-out in another tab.
 */
import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import { clearHulcData } from "./clear-data";
import { flushAllOutboxes } from "./outbox";
import {
  HULC_USER_KEY,
  SIGN_OUT_FLUSH_MS,
  bindHulcUser,
  interceptSignOut,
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
  /** Injected in tests: the last flush before sign-out. Defaults to every outbox on the page. */
  flush?: () => Promise<unknown>;
  /** Injected in tests: re-submits the sign-out form without another submit event. */
  submitForm?: (form: unknown) => void;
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

/** The real form submit: no submit event, so the listener doesn't catch it again. */
function nativeSubmit(form: unknown): void {
  HTMLFormElement.prototype.submit.call(form as HTMLFormElement);
}

export function HulcSessionGuard({ userId, canUseHulcFollowUp, auth, storage, clear, flush, submitForm }: HulcSessionGuardProps) {
  useEffect(() => {
    const store = storage === undefined ? browserStorage() : storage;
    const wipe: ClearFn = clear ?? ((args) => clearHulcData(args));
    void bindHulcUser({ userId, canUseHulcFollowUp, storage: store, clear: wipe });
    const stopSignOut =
      typeof document === "undefined"
        ? () => undefined
        : interceptSignOut({
            target: document,
            flush: flush ?? (() => flushAllOutboxes(SIGN_OUT_FLUSH_MS)),
            clear: wipe,
            submit: submitForm ?? nativeSubmit,
          });
    if (!canUseHulcFollowUp) return stopSignOut;
    const client = auth === undefined ? browserAuth() : auth;
    const stopAuth = client ? watchHulcAuth({ auth: client, storage: store, clear: wipe }) : () => undefined;
    return () => {
      stopSignOut();
      stopAuth();
    };
  }, [userId, canUseHulcFollowUp, auth, storage, clear, flush, submitForm]);
  return null;
}
