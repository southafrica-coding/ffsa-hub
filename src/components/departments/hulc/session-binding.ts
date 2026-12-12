/**
 * Binds what HULC keeps on this phone to ONE signed-in user (localStorage "hulc:user" = their
 * user id; nothing else). A different user, nobody signed in, a sign-out, or losing HULC access
 * clears it (clearHulcData). Pure: storage, the auth client and the clear function are injected.
 */
import type { ClearArgs, ClearReason, ClearResult } from "./clear-data";

export const HULC_USER_KEY = "hulc:user";

type KeyStorage = Pick<Storage, "getItem" | "setItem">;
export type ClearFn = (args: ClearArgs) => Promise<ClearResult | void>;

function read(storage: Pick<Storage, "getItem"> | null | undefined): string | null {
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
// Is HULC data on this phone? (cheap, never throws; unsure means yes)
// ---------------------------------------------------------------------------

type IdbListLike = { databases?: () => Promise<Array<{ name?: string }>> };

/**
 * Lists IndexedDB databases once: true when one starts "hulc", false when none does, null when
 * the browser can't say (no indexedDB.databases(), or it failed). Never throws.
 */
export async function probeHulcDatabases(idb: IdbListLike | null | undefined): Promise<boolean | null> {
  if (!idb || typeof idb.databases !== "function") return null;
  try {
    return (await idb.databases()).some((db) => typeof db.name === "string" && db.name.startsWith("hulc"));
  } catch {
    return null;
  }
}

/**
 * Synchronous (a submit listener must decide at once): yes when "hulc:user" is stored, when an
 * outbox is open on this page, or when the database probe found (or couldn't rule out) a HULC
 * database. Anything that throws counts as yes.
 */
export function hulcDataLikely({
  storage,
  liveOutboxes,
  databases,
}: {
  storage: Pick<Storage, "getItem"> | null | undefined;
  liveOutboxes?: () => number;
  /** probeHulcDatabases' last answer; null = unsure (not probed yet, or can't list). */
  databases: boolean | null;
}): boolean {
  try {
    if (storage?.getItem(HULC_USER_KEY)) return true;
    if (liveOutboxes && liveOutboxes() > 0) return true;
    return databases !== false;
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------------------
// Load check outside the HULC pages (signout-watch.tsx, every admin page)
// ---------------------------------------------------------------------------

let mountedGuards = 0;

/**
 * HulcSessionGuard registers while mounted: its page binds the user with the server's verified
 * id (bindHulcUser), so the admin-wide load check stands aside there. Returns the unregister.
 */
export function markSessionGuardMounted(): () => void {
  mountedGuards++;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    mountedGuards--;
  };
}

export function sessionGuardMounted(): boolean {
  return mountedGuards > 0;
}

export type MismatchOutcome = "no_data" | "same" | "unbound" | "user_mismatch" | "no_session";

/**
 * Called with the signed-in user's id (null: nobody signed in), when HULC data may be on the
 * phone (`hasData`):
 *   - nobody signed in: clear ("no_session");
 *   - "hulc:user" is someone else: clear ("user_mismatch");
 *   - "hulc:user" is this user, or not set (nothing user-bound to compare): nothing.
 * Never writes "hulc:user": only a HULC page binds a user. Whatever the viewer's roles.
 */
export async function clearIfUserMismatch(
  currentUserId: string | null,
  {
    storage,
    hasData,
    clear,
  }: {
    storage: Pick<Storage, "getItem"> | null | undefined;
    hasData: () => boolean | Promise<boolean>;
    clear: ClearFn;
  }
): Promise<MismatchOutcome> {
  let present = true;
  try {
    present = await hasData();
  } catch {
    present = true;
  }
  if (!present) return "no_data";
  if (!currentUserId) {
    await clear({ reason: "no_session" });
    return "no_session";
  }
  const stored = read(storage);
  if (!stored) return "unbound";
  if (stored === currentUserId) return "same";
  await clear({ reason: "user_mismatch" });
  return "user_mismatch";
}

/** The slice of the Supabase browser auth client the admin-wide check reads (read only). */
export interface SessionReaderLike {
  getSession(): Promise<{ data: { session: { user?: { id?: string | null } | null } | null }; error?: unknown }>;
}

export type LoadCheckOutcome = MismatchOutcome | "guarded" | "unknown";

/**
 * The admin-wide load check: reads the browser session, then clearIfUserMismatch. A session
 * read that fails (throws or returns an error) is "unknown" and clears nothing: a signed-in
 * user's waiting guests are never wiped on a guess. On a HULC page the session guard has
 * already bound the user with the server's id, so this stands aside ("guarded").
 */
export async function checkHulcSessionOnLoad({
  auth,
  storage,
  hasData,
  clear,
}: {
  auth: SessionReaderLike;
  storage: Pick<Storage, "getItem"> | null | undefined;
  hasData: () => boolean | Promise<boolean>;
  clear: ClearFn;
}): Promise<LoadCheckOutcome> {
  let userId: string | null;
  try {
    const { data, error } = await auth.getSession();
    if (error) return "unknown";
    userId = data?.session?.user?.id ?? null;
  } catch {
    return "unknown";
  }
  if (sessionGuardMounted()) return "guarded";
  return clearIfUserMismatch(userId, { storage, hasData, clear });
}

// ---------------------------------------------------------------------------
// Sign-out
// ---------------------------------------------------------------------------

/** The Hub's sign-out route (a form POST, outside HULC). */
export const SIGN_OUT_PATH = "/auth/sign-out";
/** The last flush before sign-out waits at most this long. */
export const SIGN_OUT_FLUSH_MS = 3000;

type FormLike = { getAttribute(name: string): string | null; tagName?: string };
export type SubmitEventLike = { target: unknown; preventDefault(): void };
export type SubmitTargetLike = {
  addEventListener(type: "submit", listener: (event: SubmitEventLike) => void, capture: boolean): void;
  removeEventListener(type: "submit", listener: (event: SubmitEventLike) => void, capture: boolean): void;
};

const FALLBACK_BASE = "https://hub.invalid/";

function pageHref(): string {
  try {
    return (globalThis as { location?: { href?: string } }).location?.href || FALLBACK_BASE;
  } catch {
    return FALLBACK_BASE;
  }
}

/**
 * A form whose action path ends with /auth/sign-out. Relative actions are resolved against the
 * page (`base`, default location.href), so "auth/sign-out" on /x/ is "/x/auth/sign-out".
 */
export function isSignOutForm(target: unknown, base: string = pageHref()): target is FormLike {
  if (!target || typeof (target as FormLike).getAttribute !== "function") return false;
  const tag = (target as FormLike).tagName;
  if (tag && tag.toUpperCase() !== "FORM") return false;
  const action = (target as FormLike).getAttribute("action");
  if (!action) return false;
  try {
    return new URL(action, base).pathname.replace(/\/+$/, "").endsWith(SIGN_OUT_PATH);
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
 * Catches the Hub's sign-out form (capture phase, so it runs before the browser navigates).
 * With HULC data on the phone (`hasData`, synchronous; one that throws counts as yes) it stops
 * the form, makes one last best-effort outbox flush (at most `timeoutMs`, errors ignored),
 * clears HULC's data (clearHulcData "sign_out"; also at most `timeoutMs`), then submits the SAME
 * form once with `submit`, which must not fire another submit event
 * (HTMLFormElement.prototype.submit doesn't). With no HULC data it doesn't touch the event.
 *
 * Re-entry (WeakSets, per form): a second tap while it works is held back; the form's own
 * re-submit, and anything after it, passes straight through. Returns the unsubscribe.
 */
export function interceptSignOut({
  target,
  flush,
  clear,
  submit,
  hasData = () => true,
  base,
  timeoutMs = SIGN_OUT_FLUSH_MS,
}: {
  target: SubmitTargetLike;
  flush: () => Promise<unknown>;
  clear: ClearFn;
  submit: (form: FormLike) => void;
  hasData?: () => boolean;
  /** The page URL relative actions resolve against. Defaults to location.href. */
  base?: () => string;
  timeoutMs?: number;
}): () => void {
  const working = new WeakSet<object>();
  const done = new WeakSet<object>();
  const listener = (event: SubmitEventLike) => {
    const form = event.target;
    if (!isSignOutForm(form, base ? base() : pageHref())) return;
    if (done.has(form)) return;
    if (working.has(form)) {
      event.preventDefault();
      return;
    }
    let present = true;
    try {
      present = hasData();
    } catch {
      present = true;
    }
    if (!present) return;
    event.preventDefault();
    working.add(form);
    void (async () => {
      await withTimeout(Promise.resolve().then(flush), timeoutMs);
      await withTimeout(Promise.resolve().then(() => clear({ reason: "sign_out", scope: "all" })), timeoutMs);
      working.delete(form);
      done.add(form);
      try {
        submit(form);
      } catch {
        // Nothing more to do: the data is already cleared.
      }
    })();
  };
  target.addEventListener("submit", listener, true);
  return () => target.removeEventListener("submit", listener, true);
}
