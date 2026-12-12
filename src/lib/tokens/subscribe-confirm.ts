import crypto from "crypto";
import {
  ONRAMP_CONFIRM_TTL_SECONDS,
  isOnrampSource,
  type OnrampSource,
} from "@/lib/comms/contracts";

// ============================================================
// Double opt-in confirmation tokens (stream 0B on-ramps).
//
// Stateless by design: Hub Data's 0C adds consent_basis/source/at to
// contacts but no pending or confirmed_at column, so nothing is stored at
// sign-up. The token itself carries what the confirm step needs — email,
// name, list slug, source and request time — and nothing is written until
// it comes back.
//
// Sealed with AES-256-GCM, not just signed: the token sits in a URL, and
// URLs end up in logs and link scanners, so the email and name inside it
// are encrypted as well as tamper-proof.
//
// Key: derived from UNSUBSCRIBE_TOKEN_SECRET with a purpose label, so no new
// secret is needed and a preferences token can never pass as a confirm
// token (or the other way round). Unlike preferences tokens, these expire
// (7 days).
// ============================================================

export type SubscribeConfirmClaims = {
  email: string;
  firstName: string;
  lastName: string;
  slug: string;
  source: OnrampSource;
  sourceRef: string | null;
  /** When the person asked, epoch seconds. */
  requestedAt: number;
  /** Request evidence captured at sign-up (IP / user agent), if any. */
  ip: string | null;
  userAgent: string | null;
};

type Wire = {
  v: 1;
  e: string;
  f: string;
  l: string;
  s: string;
  src: string;
  ref: string | null;
  at: number;
  exp: number;
  ip: string | null;
  ua: string | null;
};

function key(): Buffer {
  const s = process.env.UNSUBSCRIBE_TOKEN_SECRET;
  if (!s) throw new Error("UNSUBSCRIBE_TOKEN_SECRET is not configured");
  return crypto.createHash("sha256").update(`ffsa-subscribe-confirm:v1:${s}`).digest();
}

function b64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): Buffer {
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

export function signSubscribeConfirmToken(
  claims: SubscribeConfirmClaims,
  ttlSeconds = ONRAMP_CONFIRM_TTL_SECONDS
): string {
  const wire: Wire = {
    v: 1,
    e: claims.email,
    f: claims.firstName,
    l: claims.lastName,
    s: claims.slug,
    src: claims.source,
    ref: claims.sourceRef,
    at: claims.requestedAt,
    exp: claims.requestedAt + ttlSeconds,
    ip: claims.ip,
    ua: claims.userAgent ? claims.userAgent.slice(0, 200) : null,
  };
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(wire), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `c1.${b64url(Buffer.concat([iv, tag, ct]))}`;
}

export type SubscribeConfirmVerification =
  | { valid: true; claims: SubscribeConfirmClaims }
  | { valid: false; reason: "malformed" | "invalid" | "expired" };

export function verifySubscribeConfirmToken(
  token: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): SubscribeConfirmVerification {
  if (typeof token !== "string" || !token.startsWith("c1.")) {
    return { valid: false, reason: "malformed" };
  }
  const raw = b64urlDecode(token.slice(3));
  if (raw.length < 12 + 16 + 2) return { valid: false, reason: "malformed" };

  let wire: Wire;
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const pt = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
    wire = JSON.parse(pt.toString("utf8"));
  } catch {
    return { valid: false, reason: "invalid" };
  }
  if (
    !wire ||
    wire.v !== 1 ||
    typeof wire.e !== "string" ||
    typeof wire.s !== "string" ||
    typeof wire.at !== "number" ||
    typeof wire.exp !== "number" ||
    !isOnrampSource(wire.src)
  ) {
    return { valid: false, reason: "invalid" };
  }
  if (wire.exp < nowSeconds) return { valid: false, reason: "expired" };

  return {
    valid: true,
    claims: {
      email: wire.e,
      firstName: wire.f ?? "",
      lastName: wire.l ?? "",
      slug: wire.s,
      source: wire.src,
      sourceRef: wire.ref ?? null,
      requestedAt: wire.at,
      ip: wire.ip ?? null,
      userAgent: wire.ua ?? null,
    },
  };
}
