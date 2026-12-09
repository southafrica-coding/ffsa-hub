/** Safe fetch for operator-uploaded images used on Open Graph cards
 *  (event `logo_url`, store covers, preview page 1).
 *
 *  This module allowlists our Supabase storage host, refuses redirects,
 *  caps the body while streaming (including a slow-drip / hang within
 *  the timeout), and accepts only jpeg/png/webp (magic bytes; a
 *  declared content-type must agree when present). Any failure returns
 *  null; the caller falls back to a bundled wordmark or typographic /
 *  default card.
 *
 *  `events.hero_image_url` must never be passed here — it is a meta
 *  URL only, never fetched server-side.
 *
 *  Extra headers (for example a service-role Authorization) are
 *  attached only after the URL has been confirmed as our exact storage
 *  host, and are never sent onward: redirects are not followed.
 */

export const ALLOWED_LOGO_HOST = "thodakhvkcodfystnkxa.supabase.co";
export const LOGO_FETCH_TIMEOUT_MS = 5_000;
export const LOGO_MAX_BYTES = 5 * 1024 * 1024;
export const STORAGE_PATH_PREFIX = "/storage/v1/object/";
/** Sharp's documented default, set explicitly so a pixel-bomb cannot
 *  rely on the default remaining in place. */
export const SHARP_LIMIT_INPUT_PIXELS = 268402689;

const STORAGE_ACCESS = "public|sign|authenticated";

const ALLOWED_TYPES = {
  "image/jpeg": "jpeg",
  "image/jpg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
} as const;

type ImageKind = "jpeg" | "png" | "webp";

export type FetchAllowedOptions = {
  /** When set, the object path must be this exact bucket. */
  bucket?: string;
  /** Attached only after the URL is confirmed as our exact storage host.
   *  Never sent on a redirect (redirects are refused). */
  headers?: Record<string, string>;
  timeoutMs?: number;
};

/** Relative storage keys only. Rejects any `%` (so encoded traversal
 *  such as `%2e%2e` cannot slip through), `..`, backslashes, a leading
 *  `/`, `?`, `#`, NUL and other control characters, and absolute URLs. */
export function isSafeStorageKey(value: string): boolean {
  const path = value.trim();
  if (!path) return false;
  if (path.includes("%")) return false;
  if (/^[a-z][a-z0-9+.-]*:/i.test(path)) return false;
  if (path.startsWith("/") || path.startsWith("\\")) return false;
  if (path.includes("..") || path.includes("\\")) return false;
  if (path.includes("?") || path.includes("#")) return false;
  if (path.includes("://") || path.includes("@")) return false;
  for (let i = 0; i < path.length; i++) {
    const c = path.charCodeAt(i);
    if (c < 32 || c === 127) return false;
  }
  return true;
}

export function isAllowedLogoUrl(url: string): boolean {
  return isAllowedStorageObjectUrl(url);
}

/** Allowlisted https storage object on our host. When `bucket` is set,
 *  the path must be `/storage/v1/object/{public|sign|authenticated}/{bucket}/…`
 *  and the key itself must pass `isSafeStorageKey`. */
export function isAllowedStorageObjectUrl(url: string, bucket?: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username !== "" || parsed.password !== "") return false;
  if (parsed.hostname !== ALLOWED_LOGO_HOST) return false;
  if (parsed.port !== "" && parsed.port !== "443") return false;
  let pathname: string;
  try {
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    return false;
  }
  if (pathname.includes("%") || pathname.includes("\\") || pathname.includes("..")) {
    return false;
  }
  for (let i = 0; i < pathname.length; i++) {
    const c = pathname.charCodeAt(i);
    if (c < 32 || c === 127) return false;
  }
  if (!pathname.startsWith(STORAGE_PATH_PREFIX)) return false;
  if (bucket) {
    const rest = pathname.slice(STORAGE_PATH_PREFIX.length);
    const m = rest.match(new RegExp(`^(?:${STORAGE_ACCESS})\\/([^/]+)\\/(.+)$`));
    if (!m || m[1] !== bucket || !isSafeStorageKey(m[2])) return false;
  }
  return true;
}

function mediaType(header: string | null): string {
  return (header ?? "").split(";")[0].trim().toLowerCase();
}

export function sniffImageMagic(bytes: Uint8Array): ImageKind | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "webp";
  }
  return null;
}

function looksLikeSvg(bytes: Uint8Array): boolean {
  const head = Buffer.from(bytes.subarray(0, 256)).toString("utf8").trimStart().toLowerCase();
  return head.startsWith("<svg") || head.startsWith("<?xml") || head.includes("<svg");
}

async function readCapped(
  res: Response,
  maxBytes: number,
  signal?: AbortSignal
): Promise<Buffer | null> {
  if (signal?.aborted) return null;
  const declared = res.headers.get("content-length");
  if (declared !== null && declared !== "") {
    const n = Number(declared);
    if (!Number.isFinite(n) || n > maxBytes) return null;
  }
  if (!res.body) {
    if (signal?.aborted) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) return null;
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const onAbort = () => {
    void reader.cancel();
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    for (;;) {
      if (signal?.aborted) return null;
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    try {
      await reader.cancel();
    } catch {
      /* already closed */
    }
    return null;
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
  if (signal?.aborted) return null;
  return Buffer.concat(chunks, size);
}

/** Fetch an object from an allowlisted storage URL. Returns the raw
 *  bytes or null on any failure (bad host, wrong bucket, redirect,
 *  timeout, oversize, SVG, mismatched type, network error). */
export async function fetchAllowedStorageObject(
  url: string,
  opts: FetchAllowedOptions = {}
): Promise<Buffer | null> {
  if (!isAllowedStorageObjectUrl(url, opts.bucket)) return null;
  const timeoutMs = opts.timeoutMs ?? LOGO_FETCH_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const init: RequestInit = {
      redirect: "manual",
      signal: controller.signal,
    };
    if (opts.headers && Object.keys(opts.headers).length > 0) {
      init.headers = opts.headers;
    }
    // Race the abort so a fetch that ignores `signal` (or hangs
    // before undici wires it) still fails closed at the timeout.
    const fetchPromise = fetch(url, init);
    const aborted = new Promise<never>((_, reject) => {
      const fail = () =>
        reject(new DOMException("The operation was aborted.", "AbortError"));
      if (controller.signal.aborted) fail();
      else controller.signal.addEventListener("abort", fail, { once: true });
    });
    const raced = Promise.race([fetchPromise, aborted]);
    // Swallow the loser so a late AbortError is not an unhandled rejection.
    void fetchPromise.catch(() => {});
    void aborted.catch(() => {});
    const res = await raced;
    if (res.status >= 300 && res.status < 400) return null;
    if (!res.ok || res.status !== 200) return null;

    const declared = mediaType(res.headers.get("content-type"));
    const expected =
      declared && declared !== "application/octet-stream"
        ? ALLOWED_TYPES[declared as keyof typeof ALLOWED_TYPES]
        : undefined;
    if (declared && declared !== "application/octet-stream" && !expected) {
      return null;
    }

    const body = await readCapped(res, LOGO_MAX_BYTES, controller.signal);
    if (!body || body.byteLength === 0) return null;
    if (looksLikeSvg(body)) return null;
    const kind = sniffImageMagic(body);
    if (!kind) return null;
    if (expected && kind !== expected) return null;
    return body;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch a logo from an allowlisted storage URL. Returns the raw bytes
 *  or null on any failure (bad host, redirect, timeout, oversize, SVG,
 *  mismatched type, network error). */
export async function fetchAllowedLogo(
  url: string,
  opts: Pick<FetchAllowedOptions, "timeoutMs"> = {}
): Promise<Buffer | null> {
  return fetchAllowedStorageObject(url, opts);
}
