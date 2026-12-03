"use client";

/**
 * Mounted once in the admin layout, so it runs on EVERY admin page, not only HULC's. Renders
 * nothing. The server no longer sends Clear-Site-Data on sign-out: this is the whole clean-up.
 *
 * 1. Sign-out. The Hub's sign-out forms (sidebar, gate escape, org switcher) POST to
 *    /auth/sign-out. ONE document-level capture-phase "submit" listener (interceptSignOut)
 *    holds such a form back when HULC data is on the phone, makes one last best-effort outbox
 *    flush (3 s at most, errors ignored), runs clearHulcData("sign_out"), then submits the
 *    same form once. With no HULC data it doesn't touch the event.
 * 2. Load check. Reads the browser session (Supabase browser client, read only): HULC data on
 *    the phone with nobody signed in, or "hulc:user" bound to someone else, is cleared
 *    (clearIfUserMismatch). On HULC pages HulcSessionGuard does this with the server's id.
 *
 * However many times it is mounted, there is one listener (reference-counted install).
 */
import { useEffect } from "react";
import { createClient } from "@/lib/supabase/client";
import { createHulcApi } from "./api";
import { clearHulcData } from "./clear-data";
import {
  createIdbOutboxStore,
  createOutbox,
  flushAllOutboxes,
  liveOutboxCount,
  sendWithApi,
  type Outbox,
} from "./outbox";
import {
  HULC_USER_KEY,
  SIGN_OUT_FLUSH_MS,
  checkHulcSessionOnLoad,
  hulcDataLikely,
  interceptSignOut,
  probeHulcDatabases,
  type ClearFn,
  type LoadCheckOutcome,
  type SessionReaderLike,
  type SubmitTargetLike,
} from "./session-binding";

type ReadStorage = Pick<Storage, "getItem">;
type IdbListLike = { databases?: () => Promise<Array<{ name?: string }>> };

export interface SignOutWatchDeps {
  /** Where the submit listener goes. Defaults to document. */
  target?: SubmitTargetLike | null;
  /** Defaults to window.localStorage. */
  storage?: ReadStorage | null;
  /** For the database probe. Defaults to window.indexedDB. */
  indexedDB?: IdbListLike | null;
  /** How many outboxes are open on this page. Defaults to liveOutboxCount. */
  liveOutboxes?: () => number;
  /** The last flush before sign-out. Defaults to finalOutboxFlush. */
  flush?: () => Promise<unknown>;
  /** Defaults to clearHulcData with the browser's pieces. */
  clear?: ClearFn;
  /** Re-submits the sign-out form without another submit event. */
  submit?: (form: unknown) => void;
  /** Session reader for the load check. Defaults to the Hub's browser Supabase client. */
  auth?: SessionReaderLike | null;
  timeoutMs?: number;
}

function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function browserIdb(): IdbListLike | null {
  try {
    return (globalThis as { indexedDB?: IdbListLike }).indexedDB ?? null;
  } catch {
    return null;
  }
}

function browserAuth(): SessionReaderLike | null {
  try {
    return createClient().auth as unknown as SessionReaderLike;
  } catch {
    return null;
  }
}

/** The real form submit: no submit event, so the listener doesn't catch it again. */
function nativeSubmit(form: unknown): void {
  HTMLFormElement.prototype.submit.call(form as HTMLFormElement);
}

/**
 * The last flush before sign-out, at most `timeoutMs`, never throws. On a HULC page the open
 * outboxes flush. Elsewhere, the stored user's queue is opened just for this; opening deletes
 * anyone else's items unsent (createOutbox), so user B's sign-out never replays user A's.
 */
export async function finalOutboxFlush({
  timeoutMs = SIGN_OUT_FLUSH_MS,
  storage = browserStorage(),
  liveOutboxes = liveOutboxCount,
  flushLive = flushAllOutboxes,
  openOutbox = (ownerUserId: string) =>
    createOutbox({ store: createIdbOutboxStore(), send: sendWithApi(createHulcApi()), ownerUserId }),
}: {
  timeoutMs?: number;
  storage?: ReadStorage | null;
  liveOutboxes?: () => number;
  flushLive?: (timeoutMs: number) => Promise<void>;
  openOutbox?: (ownerUserId: string) => Outbox;
} = {}): Promise<void> {
  try {
    if (liveOutboxes() > 0) {
      await flushLive(timeoutMs);
      return;
    }
    const owner = storage?.getItem(HULC_USER_KEY);
    if (!owner) return;
    const outbox = openOutbox(owner);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      outbox.flush().catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
    if (timer !== undefined) clearTimeout(timer);
  } catch {
    // Best effort: sign-out goes ahead regardless.
  }
}

let installed: { count: number; stop: () => void } | null = null;
let lastLoadCheck: Promise<LoadCheckOutcome> | null = null;

/**
 * Installs the sign-out listener and starts the load check. Reference-counted: a second call
 * while installed adds no listener and repeats no check. Returns the release.
 */
export function installHulcSignOutWatch(deps: SignOutWatchDeps = {}): () => void {
  if (installed) {
    installed.count++;
  } else {
    const target = deps.target === undefined ? (typeof document === "undefined" ? null : document) : deps.target;
    const storage = deps.storage === undefined ? browserStorage() : deps.storage;
    const idb = deps.indexedDB === undefined ? browserIdb() : deps.indexedDB;
    const liveOutboxes = deps.liveOutboxes ?? liveOutboxCount;
    const clear: ClearFn = deps.clear ?? ((args) => clearHulcData(args));
    // Unsure until the probe answers: unsure counts as "HULC data here".
    let databases: boolean | null = null;
    let active = true;
    const hasData = () => hulcDataLikely({ storage, liveOutboxes, databases });

    const stopListening = target
      ? interceptSignOut({
          target,
          flush: deps.flush ?? (() => finalOutboxFlush({ timeoutMs: deps.timeoutMs, storage, liveOutboxes })),
          clear,
          submit: deps.submit ?? nativeSubmit,
          hasData,
          timeoutMs: deps.timeoutMs,
        })
      : () => undefined;

    const probe = probeHulcDatabases(idb).then((found) => {
      if (active) databases = found;
      return found;
    });
    const auth = deps.auth === undefined ? browserAuth() : deps.auth;
    lastLoadCheck = null;
    if (auth) {
      lastLoadCheck = checkHulcSessionOnLoad({
        auth,
        storage,
        hasData: async () => {
          await probe;
          return hasData();
        },
        clear,
      }).catch((): LoadCheckOutcome => "unknown");
    }

    installed = {
      count: 1,
      stop: () => {
        active = false;
        stopListening();
      },
    };
  }
  let released = false;
  return () => {
    if (released || !installed) return;
    released = true;
    installed.count--;
    if (installed.count === 0) {
      installed.stop();
      installed = null;
    }
  };
}

/** Tests:the outcome of the most recent load check. */
export function lastHulcLoadCheck(): Promise<LoadCheckOutcome> | null {
  return lastLoadCheck;
}

/** Mounted once in src/app/(admin)/layout.tsx. Props are for tests only. */
export function HulcSignOutWatch(props: SignOutWatchDeps = {}) {
  const { target, storage, indexedDB, liveOutboxes, flush, clear, submit, auth, timeoutMs } = props;
  useEffect(
    () => installHulcSignOutWatch({ target, storage, indexedDB, liveOutboxes, flush, clear, submit, auth, timeoutMs }),
    [target, storage, indexedDB, liveOutboxes, flush, clear, submit, auth, timeoutMs]
  );
  return null;
}
