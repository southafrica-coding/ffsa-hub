// ────────────────────────────────────────────────────────────
// Missio PCO → WhatsApp scheduling request — PCO webhook body
// ────────────────────────────────────────────────────────────
// Server only. PCO signs each delivery: X-PCO-Webhooks-Authenticity is the
// hex HMAC-SHA256 of the raw body with the subscription's authenticity
// secret. A delivery is a JSON:API list of EventDelivery resources; each
// one's attributes.payload is a JSON string with the changed resource.
// Nothing from the body is trusted beyond picking a plan id: the cycle
// re-reads PCO itself.

import { createHmac, timingSafeEqual } from "node:crypto";

export const PCO_AUTHENTICITY_HEADER = "x-pco-webhooks-authenticity";

/** Plan events that can change who is scheduled. */
const PLAN_EVENT = /^services\.v2\.events\.plan\.(updated|created)$/;

export function verifyPcoAuthenticity(rawBody: string, header: string | null, secret: string | null): boolean {
  if (!secret || !header) return false;
  const given = header.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  return timingSafeEqual(expected, Buffer.from(given, "hex"));
}

export type PcoDelivery = {
  deliveryId: string;
  eventName: string;
  planId: string | null;
  /** A plan change we act on. */
  relevant: boolean;
};

const digits = (v: unknown): string | null => (typeof v === "string" && /^\d{1,20}$/.test(v) ? v : null);

/** The deliveries in a webhook body. Malformed entries are dropped; never throws. */
export function parsePcoDeliveries(rawBody: string): PcoDelivery[] {
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return [];
  }
  const data = (body as { data?: unknown })?.data;
  const list = Array.isArray(data) ? data : data ? [data] : [];
  const out: PcoDelivery[] = [];
  for (const item of list.slice(0, 50)) {
    const entry = item as { id?: unknown; attributes?: { name?: unknown; payload?: unknown } };
    const deliveryId = typeof entry?.id === "string" ? entry.id.trim() : "";
    const rawName = typeof entry?.attributes?.name === "string" ? entry.attributes.name.trim().toLowerCase() : "";
    if (!deliveryId || deliveryId.length > 200 || !/^[a-z0-9_.]{1,200}$/.test(rawName)) continue;
    let planId: string | null = null;
    const payload = entry.attributes?.payload;
    if (typeof payload === "string" && payload.length <= 200_000) {
      try {
        const inner = JSON.parse(payload) as { data?: { type?: unknown; id?: unknown } };
        if (inner?.data?.type === "Plan") planId = digits(inner.data.id);
      } catch {
        planId = null;
      }
    }
    out.push({ deliveryId, eventName: rawName, planId, relevant: PLAN_EVENT.test(rawName) });
  }
  return out;
}
