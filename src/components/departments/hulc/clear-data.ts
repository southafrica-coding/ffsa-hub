/**
 * Wipes what HULC keeps on this phone: on every sign-out (signout-watch.tsx), when another
 * person (or nobody) is signed in on the same phone, and when HULC access is lost.
 *
 * ONLY HULC's own things are touched, always filtered by name prefix; nothing is cleared
 * wholesale. The Store's cache ("ffsa-store-v1"), the cart, Fleet drafts and every other app's
 * caches, IndexedDB databases and storage keys survive.
 *
 *   1. every outbox on this page (IndexedDB items and the in-memory fallback)
 *   2. every Cache Storage cache whose name starts "hulc-"
 *   3. { type: "hulc:clear" } to the HULC service worker, then unregister only HULC
 *      registrations (script path /hulc-sw.js, or a HULC scope). Other workers (Store, etc.)
 *      are never messaged or unregistered.
 *   4. every localStorage and sessionStorage key starting "hulc"
 *   5. every IndexedDB database whose name starts "hulc-" (the outbox databases), and always
 *      the known outbox names. Never a database that only happens to start "hulc".
 *
 * Scope: "all" (the default) clears all of it. "user" (the public connect card, which has no
 * signed-in user) clears what belongs to a signed-in host but keeps the card's own public queue
 * (HULC_CARD_OUTBOX_DB: no token, no user, 24 h at most), so an attendee's queued card still
 * sends.
 *
 * Each step is independent: one that throws (or a browser without the API) never stops the
 * others, and clearHulcData always resolves. Everything it touches is injected, so tests need
 * no browser.
 */
import { HULC_CARD_OUTBOX_DB, HULC_OUTBOX_DB_NAMES, clearAllOutboxes } from "./outbox";
import { HULC_CONNECT_SW_SCOPE, HULC_FOLLOW_UP_SW_SCOPE, HULC_SW_URL, isInFollowUpScope } from "./sw";

export type ClearReason =
  /** The Hub's sign-out form (signout-watch.tsx). */
  | "sign_out"
  /** The auth client's SIGNED_OUT event (e.g. a sign-out in another tab). */
  | "signed_out"
  | "user_mismatch"
  /** HULC data on the phone and nobody signed in. */
  | "no_session"
  | "role_lost"
  /** The public connect card found a host's data on the phone. */
  | "public_page";

/** "all": everything HULC keeps. "user": all but the connect card's public queue. */
export type ClearScope = "all" | "user";

export const HULC_CLEAR_MESSAGE = { type: "hulc:clear" } as const;

/** Storage keys HULC owns start with this ("hulc:user", "hulc-draft", …). */
export const HULC_PREFIX = "hulc";
/** Cache Storage caches and outbox IndexedDB databases HULC owns start with this. */
export const HULC_CACHE_PREFIX = "hulc-";

const PREFIX = HULC_PREFIX;
const CACHE_PREFIX = HULC_CACHE_PREFIX;

type StorageLike = Pick<Storage, "length" | "key" | "removeItem">;
type CachesLike = Pick<CacheStorage, "keys" | "delete">;
type IdbLike = {
  deleteDatabase(name: string): IDBOpenDBRequest | { onsuccess: unknown; onerror: unknown; onblocked: unknown };
  databases?: () => Promise<Array<{ name?: string }>>;
};
type WorkerLike = { postMessage(message: unknown): void; scriptURL?: string };
type RegistrationLike = {
  scope?: string;
  active?: WorkerLike | null;
  waiting?: WorkerLike | null;
  installing?: WorkerLike | null;
  unregister?: () => Promise<boolean>;
};
type ServiceWorkerLike = {
  controller?: WorkerLike | null;
  getRegistrations?: () => Promise<readonly RegistrationLike[]>;
};

export interface ClearDeps {
  clearOutboxes?: () => Promise<void>;
  localStorage?: StorageLike | null;
  sessionStorage?: StorageLike | null;
  caches?: CachesLike | null;
  indexedDB?: IdbLike | null;
  serviceWorker?: ServiceWorkerLike | null;
}

export interface ClearArgs {
  reason: ClearReason;
  /** Defaults to "all". */
  scope?: ClearScope;
}

export interface ClearResult {
  reason: ClearReason;
  scope: ClearScope;
  /** Steps that threw (their names only). Nothing is ever rethrown. */
  failed: string[];
}

function safe<T>(read: () => T): T | null {
  try {
    return read() ?? null;
  } catch {
    // e.g. localStorage access throws in some private modes.
    return null;
  }
}

/** The real browser's pieces; any that are missing (SSR, old browsers) are null. */
export function browserClearDeps(): ClearDeps {
  const g = globalThis as {
    localStorage?: Storage;
    sessionStorage?: Storage;
    caches?: CacheStorage;
    indexedDB?: IDBFactory;
    navigator?: { serviceWorker?: ServiceWorkerContainer };
  };
  return {
    clearOutboxes: clearAllOutboxes,
    localStorage: safe(() => g.localStorage),
    sessionStorage: safe(() => g.sessionStorage),
    caches: safe(() => g.caches),
    indexedDB: safe(() => g.indexedDB) as IdbLike | null,
    serviceWorker: safe(() => g.navigator?.serviceWorker) as ServiceWorkerLike | null,
  };
}

function clearStorage(storage: StorageLike | null | undefined): void {
  if (!storage) return;
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && key.startsWith(PREFIX)) keys.push(key);
  }
  for (const key of keys) storage.removeItem(key);
}

async function clearCaches(caches: CachesLike | null | undefined): Promise<void> {
  if (!caches) return;
  const names = await caches.keys();
  await Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX)).map((name) => caches.delete(name)));
}

function pathOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url, "https://example.invalid").pathname;
  } catch {
    return url;
  }
}

/** The worker's script is public/hulc-sw.js. */
function workerScriptIsHulc(worker: WorkerLike | null | undefined): worker is WorkerLike {
  const path = pathOf(worker?.scriptURL);
  return Boolean(path && (path === HULC_SW_URL || path.endsWith(HULC_SW_URL)));
}

/** A registration for the public card or the signed-in follow-up pages. */
export function scopeIsHulc(scope: string | undefined): boolean {
  const path = pathOf(scope);
  if (!path) return false;
  return (
    path === HULC_CONNECT_SW_SCOPE ||
    path.startsWith(HULC_CONNECT_SW_SCOPE) ||
    isInFollowUpScope(path) ||
    path === `${HULC_FOLLOW_UP_SW_SCOPE}/`
  );
}

/** Only a registration whose script or scope is HULC's is a HULC registration. Unknown = not HULC. */
export function isHulcRegistration(registration: RegistrationLike): boolean {
  if (scopeIsHulc(registration.scope)) return true;
  return [registration.active, registration.waiting, registration.installing].some(workerScriptIsHulc);
}

async function tellAndUnregisterHulcWorkers(sw: ServiceWorkerLike | null | undefined): Promise<void> {
  if (!sw) return;
  const told = new Set<WorkerLike>();
  const tell = (worker: WorkerLike | null | undefined) => {
    if (!workerScriptIsHulc(worker) || told.has(worker)) return;
    told.add(worker);
    worker.postMessage(HULC_CLEAR_MESSAGE);
  };
  tell(sw.controller);
  const registrations = sw.getRegistrations ? await sw.getRegistrations() : [];
  for (const registration of registrations) {
    if (!isHulcRegistration(registration)) continue;
    tell(registration.active);
    tell(registration.waiting);
    tell(registration.installing);
    // Unregister only this HULC registration. Store / other apps are left alone.
    if (typeof registration.unregister === "function") await registration.unregister();
  }
}

/** Resolves when the delete finishes, is blocked (it completes once connections close) or fails. */
function deleteDatabase(idb: IdbLike, name: string): Promise<void> {
  return new Promise((resolve) => {
    try {
      const req = idb.deleteDatabase(name) as { onsuccess: unknown; onerror: unknown; onblocked: unknown };
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function clearDatabases(idb: IdbLike | null | undefined, scope: ClearScope): Promise<void> {
  if (!idb) return;
  const names = new Set<string>(HULC_OUTBOX_DB_NAMES);
  if (typeof idb.databases === "function") {
    try {
      for (const db of await idb.databases()) if (db.name && db.name.startsWith(CACHE_PREFIX)) names.add(db.name);
    } catch {
      // Listing isn't essential: the known names are still deleted.
    }
  }
  // The card's public queue belongs to no user: a "user" clear keeps it.
  if (scope === "user") names.delete(HULC_CARD_OUTBOX_DB);
  await Promise.all(Array.from(names, (name) => deleteDatabase(idb, name)));
}

/** Clears everything HULC keeps on this phone. Always resolves; see the file comment. */
export async function clearHulcData({ reason, scope = "all" }: ClearArgs, deps: ClearDeps = browserClearDeps()): Promise<ClearResult> {
  const failed: string[] = [];
  const step = async (name: string, run: () => unknown) => {
    try {
      await run();
    } catch {
      failed.push(name);
    }
  };
  // The outboxes first, so their connections close before the databases are deleted. Only host
  // outboxes are ever "live" (the card's queue never is), so a "user" clear runs this too.
  await step("outbox", () => deps.clearOutboxes?.());
  await Promise.all([
    step("caches", () => clearCaches(deps.caches)),
    step("service_worker", () => tellAndUnregisterHulcWorkers(deps.serviceWorker)),
    step("local_storage", () => clearStorage(deps.localStorage)),
    step("session_storage", () => clearStorage(deps.sessionStorage)),
    step("indexed_db", () => clearDatabases(deps.indexedDB, scope)),
  ]);
  return { reason, scope, failed };
}
