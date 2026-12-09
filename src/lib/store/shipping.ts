// ============================================================
// Store — flat-fee delivery (South Africa only)
// ============================================================
// One flat delivery fee per order, store-wide, never multiplied by lines or
// quantity. Pickup at the base stays free. Pure rules, no database:
//   * the nine provinces, and a forgiving match onto the canonical name;
//   * SA phone normalisation (+27…), 4-digit postal codes;
//   * validateDeliveryDetails: phone + a full SA address, with a stable
//     { error, code, field } for every way it can fail (Hub UI maps by code).
// The fee itself lives in store_settings, read by services/store.ts
// (getShippingFeeCents / readPublicShippingFeeCents).
// ============================================================

import type { DeliveryAddress } from "./types";

export const DELIVERY_COUNTRY = "ZA";

/** The nine provinces, exactly as stored and as the UI should send them. */
export const SA_PROVINCES = [
  "Eastern Cape",
  "Free State",
  "Gauteng",
  "KwaZulu-Natal",
  "Limpopo",
  "Mpumalanga",
  "North West",
  "Northern Cape",
  "Western Cape",
] as const;
export type SaProvince = (typeof SA_PROVINCES)[number];

export const MAX_SHIPPING_FEE_CENTS = 1_000_000; // R10 000: a typo guard, not a business rule

export type DeliveryErrorCode =
  | "delivery_unavailable"
  | "invalid_country"
  | "phone_required"
  | "invalid_phone"
  | "address_required"
  | "invalid_address"
  | "invalid_province"
  | "invalid_postal_code";

export type DeliveryIssue = { ok: false; error: string; code: DeliveryErrorCode; field: string };

const fold = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
const PROVINCE_BY_FOLD = new Map<string, SaProvince>(SA_PROVINCES.map((p) => [fold(p), p]));

/** "kwazulu natal" → "KwaZulu-Natal". Null when it isn't one of the nine. */
export function normaliseProvince(raw: unknown): SaProvince | null {
  if (typeof raw !== "string") return null;
  return PROVINCE_BY_FOLD.get(fold(raw)) ?? null;
}

/**
 * An SA phone number as +27XXXXXXXXX, or null. Accepts 0821234567,
 * +27 82 123 4567, 27821234567, 0027…, and "(082) 123-4567". The 9 digits
 * after the country code start 1–8 (SA has no 0 or 9 prefixes); that covers
 * landlines (1–5) and mobiles (6–8). No attempt to check the operator.
 */
export function normaliseSaPhone(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/\(0\)/g, ""); // "+27 (0)82 …"
  if (!/^[+\d\s().-]+$/.test(s)) return null;
  let digits = s.replace(/\D/g, "");
  if (digits.startsWith("0027")) digits = digits.slice(2);
  if (digits.startsWith("27") && digits.length === 11) digits = digits.slice(2);
  else if (digits.startsWith("0") && digits.length === 10) digits = digits.slice(1);
  else return null;
  return /^[1-8]\d{8}$/.test(digits) ? `+27${digits}` : null;
}

export function isPostalCode(raw: unknown): raw is string {
  return typeof raw === "string" && /^\d{4}$/.test(raw.trim());
}

function text(v: unknown, max: number): string | null | undefined {
  // undefined = absent, null = present but unusable.
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (s.length > max) return null;
  return s || undefined;
}

const issue = (code: DeliveryErrorCode, field: string, error: string): DeliveryIssue => ({ ok: false, code, field, error });

export const DELIVERY_COPY = {
  unavailable: "Delivery isn't available for everything in your cart. Collect it at the base instead.",
  country: "We only deliver within South Africa.",
  phone: "Add a phone number so the courier can reach you.",
  invalidPhone: "That doesn't look like a South African phone number. Try 082 123 4567.",
  address: "Add your full delivery address.",
  province: "Choose one of the nine South African provinces.",
  postal: "A South African postal code is 4 digits.",
} as const;

/**
 * Validate what delivery needs: a phone and a full SA address. Returns the
 * values to store (phone as +27…, address with canonical province and
 * country "ZA"), or the first problem found, in this order: country,
 * address shape, line1, city, province, postal code, phone.
 *   address_required  – address / line1 / city / province / postal_code missing
 *   invalid_address   – a field is the wrong type or too long
 *   invalid_country   – country key present and not exactly "ZA"
 *   invalid_province  – not one of the nine
 *   invalid_postal_code – not 4 digits
 *   phone_required / invalid_phone
 */
export function validateDeliveryDetails(input: {
  address: unknown;
  phone: unknown;
}): { ok: true; address: DeliveryAddress; phone: string } | DeliveryIssue {
  const a = input.address;
  if (a === undefined || a === null) return issue("address_required", "delivery_address", DELIVERY_COPY.address);
  if (typeof a !== "object" || Array.isArray(a)) return issue("invalid_address", "delivery_address", DELIVERY_COPY.address);
  const r = a as Record<string, unknown>;

  // Country is fixed to ZA server-side and is not a buyer field. A sent
  // country key is tolerated only when it is exactly "ZA"; anything else
  // (including "za" or "South Africa") is invalid_country. Always stored as ZA.
  if (r.country !== undefined && r.country !== null && r.country !== "") {
    if (r.country !== "ZA") return issue("invalid_country", "delivery_address.country", DELIVERY_COPY.country);
  }

  const line1 = text(r.line1, 120);
  if (line1 === null) return issue("invalid_address", "delivery_address.line1", DELIVERY_COPY.address);
  if (!line1) return issue("address_required", "delivery_address.line1", DELIVERY_COPY.address);
  const line2 = text(r.line2, 120);
  if (line2 === null) return issue("invalid_address", "delivery_address.line2", DELIVERY_COPY.address);
  const suburb = text(r.suburb, 80);
  if (suburb === null) return issue("invalid_address", "delivery_address.suburb", DELIVERY_COPY.address);
  const city = text(r.city, 80);
  if (city === null) return issue("invalid_address", "delivery_address.city", DELIVERY_COPY.address);
  if (!city) return issue("address_required", "delivery_address.city", DELIVERY_COPY.address);

  const rawProvince = text(r.province, 40);
  if (rawProvince === undefined) return issue("address_required", "delivery_address.province", DELIVERY_COPY.address);
  const province = normaliseProvince(rawProvince);
  if (!province) return issue("invalid_province", "delivery_address.province", DELIVERY_COPY.province);

  if (r.postal_code === undefined || r.postal_code === null || (typeof r.postal_code === "string" && !r.postal_code.trim())) {
    return issue("address_required", "delivery_address.postal_code", DELIVERY_COPY.address);
  }
  if (!isPostalCode(r.postal_code)) return issue("invalid_postal_code", "delivery_address.postal_code", DELIVERY_COPY.postal);

  const rawPhone = typeof input.phone === "string" ? input.phone.trim() : input.phone;
  if (rawPhone === undefined || rawPhone === null || rawPhone === "") return issue("phone_required", "buyer.phone", DELIVERY_COPY.phone);
  const phone = normaliseSaPhone(rawPhone);
  if (!phone) return issue("invalid_phone", "buyer.phone", DELIVERY_COPY.invalidPhone);

  return {
    ok: true,
    phone,
    address: {
      line1,
      ...(line2 ? { line2 } : {}),
      ...(suburb ? { suburb } : {}),
      city,
      province,
      postal_code: (r.postal_code as string).trim(),
      country: DELIVERY_COUNTRY,
    },
  };
}
