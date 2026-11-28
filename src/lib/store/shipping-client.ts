// Store shipping: the ONE place the browser learns what the server's shipping
// contract looks like.
//
// Jack's call: a flat store-wide fee per order, South Africa only. Collecting
// at the base stays free. Hub Backend is building the server side on
// feat/store-shipping and has not sent the contract yet, so every name that
// crosses the wire is provisional and marked TODO(contract). Swap them here
// and nothing else (the checkout form, the admin field, the tests) needs to
// change.
//
// Errors are mapped by code (or HTTP status) to our own copy. The server's
// error text is never shown.

import { formatZar, parseRandsToCents } from "./money";

// ---------------------------------------------------------------- types ----

/** What the buyer picks on the checkout. */
export type FulfilmentChoice = "pickup" | "ship";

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

/** The form's state. province is "" until one is picked. */
export type ShippingAddressDraft = {
  line1: string;
  line2: string;
  city: string;
  province: SaProvince | "";
  postal_code: string;
};

export const emptyAddress = (): ShippingAddressDraft => ({ line1: "", line2: "", city: "", province: "", postal_code: "" });

export type ShippingFieldKey = "line1" | "city" | "province" | "postal_code" | "phone";
/** DOM order, so "focus the first error" lands on the top-most one. */
export const SHIPPING_FIELD_ORDER: readonly ShippingFieldKey[] = ["line1", "city", "province", "postal_code", "phone"];
export type ShippingErrors = Partial<Record<ShippingFieldKey, string>>;

// ----------------------------------------------- provisional wire names ----
// TODO(contract): every constant in this block is a guess. Replace with the
// names Hub Backend sends.

/** TODO(contract): public read of the flat fee. Response { fee_cents: number | null }, null = shipping is off. */
export const SHIPPING_FEE_URL = "/api/store/shipping";
/** TODO(contract): staff read (GET) and save (PUT { fee_cents }) of the flat fee. Same response shape. */
export const ADMIN_SHIPPING_FEE_URL = "/api/store/admin/shipping";
/** TODO(contract): the checkout payload's fulfilment value for shipping. */
export const FULFILMENT_SHIP_WIRE = "ship";
/**
 * TODO(contract): the spec says pickup is fulfilment "pickup". The live
 * checkout API still takes "none" | "collect" | "delivery" (src/lib/store/cart.ts),
 * so until Backend widens the enum a pickup order keeps sending that legacy
 * value untouched and only a shipped order sends the new one.
 */
export const FULFILMENT_PICKUP_WIRE = "pickup" as const;
export const USE_LEGACY_PICKUP_VALUE = true;
/** TODO(contract): the key the server's error code arrives under, in the JSON body. */
export const ERROR_CODE_KEY = "code";

// ----------------------------------------------------------- validation ----

export const POSTAL_CODE_RE = /^\d{4}$/;

/** "082 123-4567" → "0821234567"; "+27 82 123 4567" → "+27821234567". */
export function normalisePhone(raw: string): string {
  const t = raw.trim();
  const plus = t.startsWith("+") ? "+" : "";
  return plus + t.replace(/\D/g, "");
}

/** 9 to 15 digits, optional leading +. Lenient: a courier may need to reach a non-SA number. */
export function isPlausiblePhone(raw: string): boolean {
  return /^\+?\d{9,15}$/.test(normalisePhone(raw));
}

export const SHIPPING_COPY = {
  line1: "Enter the street address.",
  city: "Enter your town or city.",
  province: "Choose your province.",
  postal_code: "Enter a 4-digit postal code.",
  phoneMissing: "Enter a phone number the courier can call.",
  phoneBad: "That phone number doesn't look right. Use digits only, like 082 123 4567.",
} as const;

/** Client-side check. Pickup needs nothing. */
export function validateShipping(input: { choice: FulfilmentChoice; address: ShippingAddressDraft; phone: string }): ShippingErrors {
  if (input.choice !== "ship") return {};
  const { address: a } = input;
  const errors: ShippingErrors = {};
  if (!a.line1.trim()) errors.line1 = SHIPPING_COPY.line1;
  if (!a.city.trim()) errors.city = SHIPPING_COPY.city;
  if (!SA_PROVINCES.includes(a.province as SaProvince)) errors.province = SHIPPING_COPY.province;
  if (!POSTAL_CODE_RE.test(a.postal_code.trim())) errors.postal_code = SHIPPING_COPY.postal_code;
  if (!input.phone.trim()) errors.phone = SHIPPING_COPY.phoneMissing;
  else if (!isPlausiblePhone(input.phone)) errors.phone = SHIPPING_COPY.phoneBad;
  return errors;
}

export function firstErrorField(errors: ShippingErrors): ShippingFieldKey | null {
  return SHIPPING_FIELD_ORDER.find((k) => errors[k]) ?? null;
}

// -------------------------------------------------------------- payload ----

export type CheckoutShippingPayload = {
  fulfilment: string;
  shipping_address?: { line1: string; line2: string | null; city: string; province: SaProvince; postal_code: string };
  phone?: string;
};

/**
 * What to merge into the checkout POST body. Call validateShipping first.
 * `legacyFulfilment` is what the form sent before shipping existed ("collect"
 * when the cart has something physical, otherwise "none").
 */
export function buildShippingPayload(input: {
  choice: FulfilmentChoice;
  address: ShippingAddressDraft;
  phone: string;
  legacyFulfilment: string;
}): CheckoutShippingPayload {
  if (input.choice !== "ship") {
    return { fulfilment: USE_LEGACY_PICKUP_VALUE ? input.legacyFulfilment : FULFILMENT_PICKUP_WIRE };
  }
  const a = input.address;
  return {
    fulfilment: FULFILMENT_SHIP_WIRE,
    shipping_address: {
      line1: a.line1.trim(),
      line2: a.line2.trim() || null,
      city: a.city.trim(),
      province: a.province as SaProvince,
      postal_code: a.postal_code.trim(),
    },
    phone: normalisePhone(input.phone),
  };
}

// ------------------------------------------------------------------ fee ----

/** "R 85" for a fee, "Free" for 0. */
export const formatShippingFee = (cents: number): string => (cents === 0 ? "Free" : formatZar(cents));

const MAX_FEE_CENTS = 500_000; // R5 000: a typo guard, not a business rule

function readFee(body: unknown): number | null | undefined {
  // TODO(contract): response key.
  const v = (body as { fee_cents?: unknown } | null)?.fee_cents;
  if (v === null) return null;
  return typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined;
}

/**
 * The flat fee in cents. null means "shipping isn't on" (or couldn't be read):
 * the checkout then offers collection only, which is always safe.
 */
export async function fetchShippingFee(fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<number | null> {
  try {
    const res = await fetchImpl(SHIPPING_FEE_URL, { signal, headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    return readFee(await res.json().catch(() => null)) ?? null;
  } catch {
    return null;
  }
}

/** Rand text from the admin field → cents, or our own error copy. */
export function parseFeeInput(input: string): { ok: true; cents: number } | { ok: false; message: string } {
  const cents = parseRandsToCents(input.trim());
  if (cents === null) return { ok: false, message: "Enter an amount in rand, like 85 or 85.50. Use 0 for free shipping." };
  if (cents > MAX_FEE_CENTS) return { ok: false, message: "That's more than R 5 000. Check the amount." };
  return { ok: true, cents };
}

/** Cents → what goes in the admin field: "85" or "85.50". */
export const feeToInput = (cents: number): string => (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2));

// ---------------------------------------------------------------- admin ----

export type FeeResult = { ok: true; feeCents: number | null } | { ok: false; message: string };

const errorCode = (body: unknown): string | null => {
  const c = (body as Record<string, unknown> | null)?.[ERROR_CODE_KEY];
  return typeof c === "string" ? c : null;
};

/** Admin errors by HTTP status and code only. */
export function adminShippingErrorMessage(status: number, code: string | null): string {
  // TODO(contract): codes.
  if (code === "invalid_fee") return "That amount isn't valid. Enter a rand amount, like 85.";
  if (status === 401) return "You've been signed out. Sign in again to change this.";
  if (status === 403) return "Your account can view this but not change it.";
  if (status === 429) return "Too many tries. Wait a minute and try again.";
  if (status === 400 || status === 422) return "That amount isn't valid. Enter a rand amount, like 85.";
  return "We couldn't save that. Try again in a moment.";
}

export async function loadAdminShippingFee(fetchImpl: typeof fetch = fetch): Promise<FeeResult> {
  try {
    const res = await fetchImpl(ADMIN_SHIPPING_FEE_URL, { headers: { Accept: "application/json" } });
    const body = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, message: res.status === 403 || res.status === 401 ? adminShippingErrorMessage(res.status, errorCode(body)) : "We couldn't load the shipping fee. Try again." };
    const fee = readFee(body);
    if (fee === undefined) return { ok: false, message: "We couldn't load the shipping fee. Try again." };
    return { ok: true, feeCents: fee };
  } catch {
    return { ok: false, message: "You look offline. Try again when you're connected." };
  }
}

export async function saveAdminShippingFee(feeCents: number, fetchImpl: typeof fetch = fetch): Promise<FeeResult> {
  try {
    const res = await fetchImpl(ADMIN_SHIPPING_FEE_URL, {
      method: "PUT", // TODO(contract): verb
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ fee_cents: feeCents }), // TODO(contract): key
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, message: adminShippingErrorMessage(res.status, errorCode(body)) };
    // Trust what the server says it stored; fall back to what we sent.
    const fee = readFee(body);
    return { ok: true, feeCents: fee === undefined ? feeCents : fee };
  } catch {
    return { ok: false, message: "You look offline. Try again when you're connected." };
  }
}

// ------------------------------------------------------ checkout errors ----

export type CheckoutShippingError = { message: string; field?: ShippingFieldKey };

/**
 * A shipped order the server refused: our copy by code. Unknown or missing
 * codes get the generic line, never the server's text.
 */
export function checkoutShippingError(status: number, body: unknown): CheckoutShippingError {
  const code = errorCode(body);
  // TODO(contract): codes.
  switch (code) {
    case "shipping_unavailable":
      return { message: "Shipping isn't available right now. Collect at the base instead, or try again later." };
    case "shipping_fee_changed":
      return { message: "The shipping fee has changed. Check the total and place your order again." };
    case "address_invalid":
      return { message: "Check your delivery address.", field: "line1" };
    case "province_invalid":
      return { message: SHIPPING_COPY.province, field: "province" };
    case "postal_code_invalid":
      return { message: SHIPPING_COPY.postal_code, field: "postal_code" };
    case "phone_required":
      return { message: SHIPPING_COPY.phoneMissing, field: "phone" };
    case "phone_invalid":
      return { message: SHIPPING_COPY.phoneBad, field: "phone" };
  }
  if (status === 429) return { message: "Too many tries. Wait a few minutes and try again." };
  return { message: "We couldn't start checkout. Check your details and try again." };
}
