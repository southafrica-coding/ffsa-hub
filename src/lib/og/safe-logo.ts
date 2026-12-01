/** Safe fetch for event `logo_url` values used on Open Graph cards.
 *
 *  Logos are operator-uploaded URLs, so this module allowlists our
 *  Supabase storage host, refuses redirects, caps the body while
 *  streaming, and accepts only jpeg/png/webp (content-type AND magic
 *  bytes). Any failure returns null; the card falls back to a bundled
 *  wordmark. `events.hero_image_url` must never be passed here — it is
 *  a meta URL only, never fetched server-side.
 */

export const ALLOWED_LOGO_HOST = "thodakhvkcodfystnkxa.supabase.co";
export const LOGO_FETCH_TIMEOUT_MS = 5_000;
export const LOGO_MAX_BYTES = 5 * 1024 * 1024;
export const STORAGE_PATH_PREFIX = "/storage/v1/object/";

const ALLOWED_TYPES = {
  "image/jpeg": "jpeg",
  "image/jpg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
} as const;

type ImageKind = "jpeg" | "png" | "webp";

export function isAllowedLogoUrl(url: string): boolean {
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
  if (pathname.includes("\\") || pathname.includes("..")) return false;
  return pathname.startsWith(STORAGE_PATH_PREFIX);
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
  maxBytes: number
): Promise<Buffer | null> {
  const declared = res.headers.get("content-length");
  if (declared !== null && declared !== "") {
    const n = Number(declared);
    if (!Number.isFinite(n) || n > maxBytes) return null;
  }
  if (!res.body) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) return null;
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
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
  }
  return Buffer.concat(chunks, size);
}

/** Fetch a logo from an allowlisted storage URL. Returns the raw bytes
 *  or null on any failure (bad host, redirect, timeout, oversize, SVG,
 *  mismatched type, network error). */
export async function fetchAllowedLogo(url: string): Promise<Buffer | null> {
  if (!isAllowedLogoUrl(url)) return null;
  let res: Response;
  try {
    res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(LOGO_FETCH_TIMEOUT_MS),
    });
  } catch {
    return null;
  }
  if (res.status >= 300 && res.status < 400) return null;
  if (!res.ok || res.status !== 200) return null;

  const declared = mediaType(res.headers.get("content-type"));
  const expected = ALLOWED_TYPES[declared as keyof typeof ALLOWED_TYPES];
  if (!expected) return null;

  const body = await readCapped(res, LOGO_MAX_BYTES);
  if (!body || body.byteLength === 0) return null;
  if (looksLikeSvg(body)) return null;
  const kind = sniffImageMagic(body);
  if (!kind || kind !== expected) return null;
  return body;
}
