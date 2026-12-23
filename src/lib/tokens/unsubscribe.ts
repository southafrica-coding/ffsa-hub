import crypto from "crypto";

// ============================================================
// Signed preferences tokens — HMAC-SHA256.
// Payload: { c: contactId, cmp: campaignId|null, iat: epochSeconds }
// Embedded in campaign email footers and the List-Unsubscribe header;
// verified by /preferences, /api/preferences and the RFC 8058 one-click
// endpoint (/api/unsubscribe/one-click).
//
// NEVER EXPIRES (stream 0B, finding F2). An opt-out link must work for as
// long as the email exists — POPIA s69(4) and the Gmail/Yahoo bulk-sender
// rules both expect it. Tokens minted before this change carry an `exp`
// field; it is signed, so those tokens still verify, and it is ignored.
// The HMAC signature is what makes the token trustworthy, and it is still
// checked on every use.
//
// The campaign id is optional and carries audience context so
// the preferences page can highlight which labels sent this
// particular email (the recipient still sees / can edit all of
// their labels — campaign context is just a visual hint).
// ============================================================

type Payload = { c: string; cmp: string | null; iat?: number; exp?: number };

function secret(): string {
  const s = process.env.UNSUBSCRIBE_TOKEN_SECRET;
  if (!s) throw new Error("UNSUBSCRIBE_TOKEN_SECRET is not configured");
  return s;
}

function b64url(buf: Buffer): string {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function b64urlDecode(s: string): Buffer {
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

export function signPrefsToken(
  contactId: string,
  campaignId: string | null
): string {
  const payload: Payload = {
    c: contactId,
    cmp: campaignId,
    iat: Math.floor(Date.now() / 1000),
  };
  const body = b64url(Buffer.from(JSON.stringify(payload)));
  const sig = b64url(
    crypto.createHmac("sha256", secret()).update(body).digest()
  );
  return `${body}.${sig}`;
}

export function verifyPrefsToken(
  token: string
): { valid: boolean; contactId?: string; campaignId?: string | null; reason?: string } {
  const parts = (token || "").split(".");
  if (parts.length !== 2) return { valid: false, reason: "malformed" };
  const [body, sig] = parts;

  const expected = b64url(
    crypto.createHmac("sha256", secret()).update(body).digest()
  );
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: "bad signature" };
  }

  let payload: Payload;
  try {
    payload = JSON.parse(b64urlDecode(body).toString("utf8"));
  } catch {
    return { valid: false, reason: "bad payload" };
  }
  if (!payload || typeof payload.c !== "string" || !payload.c) {
    return { valid: false, reason: "bad payload" };
  }
  // No expiry check, on purpose: see the header comment.
  return {
    valid: true,
    contactId: payload.c,
    campaignId: payload.cmp ?? null,
  };
}
