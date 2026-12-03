import { createHmac, hkdfSync } from "node:crypto";

// HMAC of the client IP for hulc capture rows (rate_key_hash). Same derivation
// as Missio's connect key (HKDF over SUPABASE_SERVICE_ROLE_KEY, no new secret)
// but its own info string, so the two never collide. Copied, not imported:
// HULC code does not import src/lib/missio/*. The raw IP is never stored.

const SALT = "ffsa-hub";
const HULC_CONNECT_RATE_INFO = "hulc-connect-rate-v1";

export function hulcRateKeyHash(ip: string): string | null {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) return null;
  const key = Buffer.from(hkdfSync("sha256", secret, SALT, HULC_CONNECT_RATE_INFO, 32));
  return createHmac("sha256", key).update(ip).digest("base64url");
}
