/**
 * Internal path safe to use after the auth code exchange.
 * Protocol-relative URLs, schemes, backslashes, control characters, and
 * encoded forms of those (including double encoding) are rejected.
 */
const CONTROL_OR_WHITESPACE = /[\u0000-\u001F\u007F\s]/;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const ENCODED_SLASH_OR_BACKSLASH = /%2f%2f|%5c/i;
const MAX_DECODE_ITERATIONS = 5;
const BASE = "https://hub.invalid";
/** Same-site post-login / callback targets longer than this are refused. */
export const SAFE_REDIRECT_MAX_LENGTH = 2048;

function blocked(value: string): boolean {
  return (
    CONTROL_OR_WHITESPACE.test(value) ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    SCHEME.test(value) ||
    ENCODED_SLASH_OR_BACKSLASH.test(value)
  );
}

/**
 * The same checks for a fully decoded form, on the path part only (before ? or #).
 * A decoded query may hold spaces ("?q=a%20b") or an ampersand without being able
 * to send anyone off the site; only how the string starts can do that.
 */
function blockedDecoded(value: string): boolean {
  const path = value.split(/[?#]/, 1)[0] ?? "";
  return blocked(path) || ENCODED_SLASH_OR_BACKSLASH.test(value);
}

/**
 * Returns the path as it was given (normalised, still percent-encoded once), so
 * "/x?q=a%20b&c=d%26e" comes back unchanged and keeps its meaning. It is never
 * the decoded form: decoding is only used to look for a hidden "//" or "\\".
 */
export function safeRedirect(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.length > SAFE_REDIRECT_MAX_LENGTH) return null;
  if (blocked(value)) return null;

  let v = value;
  for (let i = 0; i < MAX_DECODE_ITERATIONS; i++) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(v);
    } catch {
      return null;
    }
    if (decoded === v) {
      if (blockedDecoded(v)) return null;
      const u = new URL(value, BASE);
      if (u.origin !== BASE) return null;
      const redirect = u.pathname + u.search + u.hash;
      // Path normalization can turn "/.//evil.com" into "//evil.com".
      // new URL(next, origin) would then leave the site, so reject that too.
      if (blocked(redirect)) return null;
      if (new URL(redirect, BASE).origin !== BASE) return null;
      return redirect;
    }
    v = decoded;
    if (blockedDecoded(v)) return null;
  }

  return null;
}
