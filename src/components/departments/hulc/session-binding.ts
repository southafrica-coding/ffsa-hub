/**
 * Binds what HULC keeps on this phone to ONE signed-in user (localStorage "hulc:user" = their
 * user id; nothing else). A different user, a sign-out, or losing HULC access clears it all
 * (clearHulcData). Pure: storage, the auth client and the clear function are injected.
 */
import type { ClearReason, ClearResult } from "./clear-data";

export const HULC_USER_KEY = "hulc:user";

type KeyStorage = Pick<Storage, "getItem" | "setItem">;
export type ClearFn = (args: { reason: ClearReason }) => Promise<ClearResult | void>;

function read(storage: KeyStorage | null | undefined): string | null {
  try {
    return storage?.getItem(HULC_USER_KEY) ?? null;
  } catch {
    return null;
  }
}

function write(storage: KeyStorage | null | undefined, userId: string): void {
  try {
    storage?.setItem(HULC_USER_KEY, userId);
  } catch {
    // Storage full or blocked: the next load compares again.
  }
}

export type BindOutcome = "bound" | "same" | "rebound" | "role_lost";

/**
 * On a HULC page load:
 *   - no HULC access (canUseHulcFollowUp false): clear, "role_lost";
 *   - "hulc:user" set to someone else: clear, then store this user, "rebound";
 *   - not set: store this user, "bound";
 *   - the same user: nothing, "same".
 */
export async function bindHulcUser({
  userId,
  canUseHulcFollowUp,
  storage,
  clear,
}: {
  userId: string;
  canUseHulcFollowUp: boolean;
  storage: KeyStorage | null | undefined;
  clear: ClearFn;
}): Promise<BindOutcome> {
  if (!canUseHulcFollowUp) {
    await clear({ reason: "role_lost" });
    return "role_lost";
  }
  const stored = read(storage);
  if (stored === userId) return "same";
  if (stored) {
    await clear({ reason: "user_mismatch" });
    write(storage, userId);
    return "rebound";
  }
  write(storage, userId);
  return "bound";
}

/** The slice of the Supabase browser auth client the guard uses. */
export interface AuthLike {
  onAuthStateChange(
    callback: (event: string, session: { user?: { id?: string | null } | null } | null) => void
  ): { data: { subscription: { unsubscribe(): void } } };
}

/**
 * Should an auth event clear HULC's data? SIGNED_OUT always; any event carrying a session for
 * a user other than the bound one, too. (An event with no session other than SIGNED_OUT, e.g.
 * INITIAL_SESSION before cookies are read, is left alone.)
 */
export function authEventClears(
  event: string,
  session: { user?: { id?: string | null } | null } | null,
  boundUserId: string | null
): ClearReason | null {
  if (event === "SIGNED_OUT") return "signed_out";
  const id = session?.user?.id ?? null;
  if (id && boundUserId && id !== boundUserId) return "user_mismatch";
  return null;
}

/**
 * Listens to the auth client while a HULC page is open. Returns the unsubscribe. A new user's
 * id is stored once their data has been cleared; on sign-out the key is cleared with the rest.
 */
export function watchHulcAuth({
  auth,
  storage,
  clear,
}: {
  auth: AuthLike;
  storage: KeyStorage | null | undefined;
  clear: ClearFn;
}): () => void {
  const { data } = auth.onAuthStateChange((event, session) => {
    const reason = authEventClears(event, session, read(storage));
    if (!reason) return;
    const nextUser = reason === "user_mismatch" ? (session?.user?.id ?? null) : null;
    void clear({ reason }).then(() => {
      if (nextUser) write(storage, nextUser);
    });
  });
  return () => data.subscription.unsubscribe();
}

// ---------------------------------------------------------------------------
// Sign-out
// ---------------------------------------------------------------------------

/** The Hub's sign-out route (a form POST, outside HULC). */
export const SIGN_OUT_PATH = "/auth/sign-out";
/** The last flush before sign-out waits at most this long. */
export const SIGN_OUT_FLUSH_MS = 3000;

type FormLike = { getAttribute(name: string): string | null; tagName?: string };
type SubmitEventLike = { target: unknown; preventDefault(): void };
type EventTargetLike = {
  addEventListener(type: "submit", listener: (event: SubmitEventLike) => void, capture: boolean): void;
  removeEventListener(type: "submit", listener: (event: SubmitEventLike) => void, capture: boolean): void;
};

/** A form whose action path ends with /auth/sign-out (relative or absolute). */
export function isSignOutForm(target: unknown): target is FormLike {
  if (!target || typeof (target as FormLike).getAttribute !== "function") return false;
  const tag = (target as FormLike).tagName;
  if (tag && tag.toUpperCase() !== "FORM") return false;
  const action = (target as FormLike).getAttribute("action");
  if (!action) return false;
  try {
    return new URL(action, "https://hub.invalid").pathname.replace(/\/+$/, "").endsWith(SIGN_OUT_PATH);
  } catch {
    return false;
  }
}

function withTimeout(task: Promise<unknown>, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    task.then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      () => {
        clearTimeout(timer);
        resolve();
      }
    );
  });
}

/**
 * Catches the Hub's sign-out form on a HULC page (capture phase, so it runs before the
 * browser navigates): stops it, makes one last best-effort outbox flush (at most
 * SIGN_OUT_FLUSH_MS), clears HULC's data (the server's Clear-Site-Data is the main wipe; this
 * is the backup), then submits the same form for real. `submit` must not fire another submit
 * event (HTMLFormElement.prototype.submit doesn't). Returns the unsubscribe.
 */
export function interceptSignOut({
  target,
  flush,
  clear,
  submit,
  timeoutMs = SIGN_OUT_FLUSH_MS,
}: {
  target: EventTargetLike;
  flush: () => Promise<unknown>;
  clear: ClearFn;
  submit: (form: FormLike) => void;
  timeoutMs?: number;
}): () => void {
  let busy = false;
  const listener = (event: SubmitEventLike) => {
    if (!isSignOutForm(event.target)) return;
    event.preventDefault();
    if (busy) return;
    busy = true;
    const form = event.target;
    void (async () => {
      await withTimeout(Promise.resolve().then(flush), timeoutMs);
      await withTimeout(Promise.resolve().then(() => clear({ reason: "signed_out" })), timeoutMs);
      busy = false;
      submit(form);
    })();
  };
  target.addEventListener("submit", listener, true);
  return () => target.removeEventListener("submit", listener, true);
}
