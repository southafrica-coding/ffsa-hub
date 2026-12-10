// Store shipping: the ONE place the browser talks to the shipping contract.
//
// Contract: docs/store-shipping.md on Hub Backend's feat/store-shipping
// (local commit 6007c01f). This UI branch does not include the server code.
// Errors are mapped by `code` (and `field`) to our own copy. The server's
// error text is never shown.

import { formatZar, parseRandsToCents } from "./money";

// ---------------------------------------------------------------- types ----

/** What the buyer picks. These are also the checkout `fulfilment` values, except digital-only carts send `"none"`. */
export type FulfilmentChoice = "collect" | "delivery";
export type FulfilmentWire = "none" | "collect" | "delivery";

/** The nine provinces, used if GET /api/store/shipping hasn't arrived yet. */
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

export type ShippingAddressDraft = {
  line1: string;
  line2: string;
  suburb: string;
  city: string;
  province: string;
  postal_code: string;
};

export const emptyAddress = (): ShippingAddressDraft => ({
  line1: "",
  line2: "",
  suburb: "",
  city: "",
  province: "",
  postal_code: "",
});

export type ShippingFieldKey = "fulfilment" | "line1" | "line2" | "suburb" | "city" | "province" | "postal_code" | "phone" | "country";
/** DOM order, so "focus the first error" lands on the top-most one. */
export const SHIPPING_FIELD_ORDER: readonly ShippingFieldKey[] = [
  "fulfilment",
  "line1",
  "line2",
  "suburb",
  "city",
  "province",
  "postal_code",
  "phone",
  "country",
];
export type ShippingErrors = Partial<Record<ShippingFieldKey, string>>;

// -------------------------------------------------------------- endpoints ----

/** GET /api/store/shipping → { country, provinces, feeCents, deliveryEnabled } */
export const SHIPPING_FEE_URL = "/api/store/shipping";
/** GET /api/store/admin/shipping → { feeCents } (feeCents may be null); PATCH { feeCents } → { success: true, feeCents } */
export const ADMIN_SHIPPING_FEE_URL = "/api/store/admin/shipping";

export const MAX_SHIPPING_FEE_CENTS = 1_000_000; // R10 000, matching the server typo guard
export const LINE_MAX = 120;
export const CITY_MAX = 80;

// ----------------------------------------------------------- SA phone ----
// Mirrors src/lib/store/shipping.ts on feat/store-shipping. Accepts 082…,
// +27…, 27…, 0027… and +27 (0)…; stores +27XXXXXXXXX. The 9 digits after
// the country code start 1–8 (landlines 1–5, mobiles 6–8).

/** An SA phone as +27XXXXXXXXX, or null if it isn't one. */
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

// ----------------------------------------------------------- validation ----

export const POSTAL_CODE_RE = /^\d{4}$/;

export const SHIPPING_COPY = {
  line1: "Enter the street address.",
  city: "Enter your town or city.",
  province: "Choose one of the nine South African provinces.",
  postal_code: "A South African postal code is 4 digits.",
  phoneMissing: "Add a phone number so the courier can reach you.",
  phoneBad: "That doesn't look like a South African phone number. Try 082 123 4567.",
  address: "Add your full delivery address.",
  tooLongLine: "Use up to 120 characters.",
  tooLongCity: "Use up to 80 characters.",
  country: "We only deliver within South Africa.",
  unavailable: "Delivery isn't available for everything in your cart. Collect at the base instead.",
  collectOnly: "Shipping isn't available for these items.",
} as const;

function tooLong(s: string, max: number): boolean {
  return s.trim().length > max;
}

/** Client-side check. Collection and digital-only need nothing. */
export function validateShipping(input: {
  choice: FulfilmentChoice | "none";
  address: ShippingAddressDraft;
  phone: string;
  provinces?: readonly string[];
}): ShippingErrors {
  if (input.choice !== "delivery") return {};
  const { address: a } = input;
  const allowed = input.provinces?.length ? input.provinces : SA_PROVINCES;
  const errors: ShippingErrors = {};
  if (!a.line1.trim()) errors.line1 = SHIPPING_COPY.line1;
  else if (tooLong(a.line1, LINE_MAX)) errors.line1 = SHIPPING_COPY.tooLongLine;
  if (tooLong(a.line2, LINE_MAX)) errors.line2 = SHIPPING_COPY.tooLongLine;
  if (tooLong(a.suburb, CITY_MAX)) errors.suburb = SHIPPING_COPY.tooLongCity;
  if (!a.city.trim()) errors.city = SHIPPING_COPY.city;
  else if (tooLong(a.city, CITY_MAX)) errors.city = SHIPPING_COPY.tooLongCity;
  if (!allowed.includes(a.province)) errors.province = SHIPPING_COPY.province;
  if (!POSTAL_CODE_RE.test(a.postal_code.trim())) errors.postal_code = SHIPPING_COPY.postal_code;
  if (!input.phone.trim()) errors.phone = SHIPPING_COPY.phoneMissing;
  else if (!normaliseSaPhone(input.phone)) errors.phone = SHIPPING_COPY.phoneBad;
  return errors;
}

export function firstErrorField(errors: ShippingErrors): ShippingFieldKey | null {
  return SHIPPING_FIELD_ORDER.find((k) => errors[k]) ?? null;
}

// -------------------------------------------------------------- payload ----

export type DeliveryAddressPayload = {
  line1: string;
  line2?: string;
  suburb?: string;
  city: string;
  province: string;
  postal_code: string;
};

export type CheckoutShippingPayload = {
  fulfilment: FulfilmentWire;
  delivery_address?: DeliveryAddressPayload;
};

/** What to merge into the checkout POST. Phone goes on `buyer.phone`, not here. */
export function buildShippingPayload(input: {
  choice: FulfilmentChoice | "none";
  address: ShippingAddressDraft;
}): CheckoutShippingPayload {
  if (input.choice !== "delivery") return { fulfilment: input.choice };
  const a = input.address;
  const line2 = a.line2.trim();
  const suburb = a.suburb.trim();
  return {
    fulfilment: "delivery",
    delivery_address: {
      line1: a.line1.trim(),
      ...(line2 ? { line2 } : {}),
      ...(suburb ? { suburb } : {}),
      city: a.city.trim(),
      province: a.province,
      postal_code: a.postal_code.trim(),
    },
  };
}

/** buyer.phone: normalised +27… when delivering; as typed (or omitted) otherwise. */
export function buyerPhoneForCheckout(choice: FulfilmentChoice | "none", phone: string): string | null {
  if (choice === "delivery") return normaliseSaPhone(phone);
  const t = phone.trim();
  return t || null;
}

/** Which fulfilment to send, from the quote's options and the buyer's pick. */
export function wireFulfilment(options: readonly FulfilmentWire[] | undefined, choice: FulfilmentChoice): FulfilmentWire {
  const opts = options ?? [];
  if (opts.includes("delivery") && choice === "delivery") return "delivery";
  if (opts.includes("collect")) return "collect";
  return "none";
}

export type DeliveryUi = "none" | "collect-only" | "choice";

/**
 * How the Delivery section should look. Public settings with a null fee or
 * deliveryEnabled: false hide the shipping card (collect-only), unless the
 * quote itself priced delivery for this cart (a number in deliveryFeeCents):
 * the printed Year-End Review has its own server-side fee, so its cart can be
 * shipped while the store-wide fee is unset. A delivery_unavailable response
 * from quote or checkout always falls back to collect-only.
 */
export function deliveryUiFromQuote(
  quote: { fulfilmentOptions?: readonly string[]; needsShipping?: boolean; deliveryFeeCents?: number | null } | null,
  settings?: { feeCents: number | null; deliveryEnabled?: boolean } | null,
  deliveryBlocked = false,
): DeliveryUi {
  if (!quote) return "none";
  const opts = quote.fulfilmentOptions;
  let ui: DeliveryUi;
  if (opts) {
    if (opts.includes("delivery")) ui = "choice";
    else if (opts.includes("collect")) ui = "collect-only";
    else ui = "none";
  } else {
    // Older quote shape (no fulfilmentOptions): physical carts can still be collected.
    ui = quote.needsShipping ? "collect-only" : "none";
  }
  const quotePricedDelivery = typeof quote.deliveryFeeCents === "number";
  const shippingOff = !quotePricedDelivery && !!settings && (settings.feeCents === null || settings.deliveryEnabled === false);
  if ((shippingOff || deliveryBlocked) && ui === "choice") return "collect-only";
  return ui;
}

// ------------------------------------------------------------------ fee ----

/** "R 85" for a fee, "Free" for 0. */
export const formatShippingFee = (cents: number): string => (cents === 0 ? "Free" : formatZar(cents));

export type PublicShipping = {
  country: "ZA";
  provinces: string[];
  feeCents: number | null;
  deliveryEnabled: boolean;
};

function isNonNegInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

export function parsePublicShipping(body: unknown): PublicShipping | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (b.feeCents !== null && !isNonNegInt(b.feeCents)) return null;
  const raw = Array.isArray(b.provinces) ? b.provinces.filter((p): p is string => typeof p === "string" && p.length > 0) : [];
  return {
    country: "ZA",
    provinces: raw.length ? raw : [...SA_PROVINCES],
    feeCents: b.feeCents === null ? null : b.feeCents,
    deliveryEnabled: b.deliveryEnabled === true,
  };
}

/** Public shipping settings for the checkout (provinces + fee preview). Null if it couldn't be read. */
export async function fetchPublicShipping(fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<PublicShipping | null> {
  try {
    const res = await fetchImpl(SHIPPING_FEE_URL, { signal, headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    return parsePublicShipping(await res.json().catch(() => null));
  } catch {
    return null;
  }
}

/** Rand text from the admin field → cents, or our own error copy. */
export function parseFeeInput(input: string): { ok: true; cents: number } | { ok: false; message: string } {
  const cents = parseRandsToCents(input.trim());
  if (cents === null) return { ok: false, message: "Enter an amount in rand, like 85 or 85.50. Use 0 for free shipping." };
  if (cents > MAX_SHIPPING_FEE_CENTS) return { ok: false, message: "That's more than R 10 000. Check the amount." };
  return { ok: true, cents };
}

/** Cents → what goes in the admin field: "85" or "85.50". */
export const feeToInput = (cents: number): string => (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2));

// ---------------------------------------------------------------- admin ----

export type AdminShipping = { feeCents: number | null };
export type FeeResult =
  | { ok: true; feeCents: number | null }
  | { ok: false; message: string; unavailable?: boolean };

export const SETTINGS_UNAVAILABLE_COPY = "Shipping settings aren't available yet";

const errorCode = (body: unknown): string | null => {
  const c = (body as Record<string, unknown> | null)?.code;
  return typeof c === "string" ? c : null;
};

const errorField = (body: unknown): string | null => {
  const f = (body as Record<string, unknown> | null)?.field;
  return typeof f === "string" ? f : null;
};

/** Admin errors by HTTP status and code only — never the server's text. */
export function adminShippingErrorMessage(status: number, code: string | null): string {
  if (code === "store_settings_unavailable" || status === 503) return SETTINGS_UNAVAILABLE_COPY;
  if (code === "invalid_fee") return "That amount isn't valid. Enter a rand amount, like 85.";
  if (code === "db_error" || status === 500) return "We couldn't save that. Try again in a moment.";
  if (status === 401) return "You've been signed out. Sign in again to change this.";
  if (status === 403) return "Your account can view this but not change it.";
  if (status === 429) return "Too many tries. Wait a minute and try again.";
  if (status === 400 || status === 422) return "That amount isn't valid. Enter a rand amount, like 85.";
  return "We couldn't save that. Try again in a moment.";
}

export function isSettingsUnavailable(status: number, body: unknown): boolean {
  return status === 503 || errorCode(body) === "store_settings_unavailable";
}

export function parseAdminShipping(body: unknown): AdminShipping | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (b.feeCents === null) return { feeCents: null };
  if (!isNonNegInt(b.feeCents)) return null;
  return { feeCents: b.feeCents };
}

export async function loadAdminShippingFee(fetchImpl: typeof fetch = fetch): Promise<FeeResult> {
  try {
    const res = await fetchImpl(ADMIN_SHIPPING_FEE_URL, { headers: { Accept: "application/json" } });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      if (isSettingsUnavailable(res.status, body)) return { ok: false, message: SETTINGS_UNAVAILABLE_COPY, unavailable: true };
      return {
        ok: false,
        message: errorCode(body) === "db_error" || res.status === 500 ? "We couldn't load the shipping fee. Try again." : adminShippingErrorMessage(res.status, errorCode(body)),
      };
    }
    const parsed = parseAdminShipping(body);
    if (!parsed) return { ok: false, message: "We couldn't load the shipping fee. Try again." };
    return { ok: true, ...parsed };
  } catch {
    return { ok: false, message: "You look offline. Try again when you're connected." };
  }
}

export async function saveAdminShippingFee(feeCents: number, fetchImpl: typeof fetch = fetch): Promise<FeeResult> {
  try {
    const res = await fetchImpl(ADMIN_SHIPPING_FEE_URL, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ feeCents }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      if (isSettingsUnavailable(res.status, body)) return { ok: false, message: SETTINGS_UNAVAILABLE_COPY, unavailable: true };
      return { ok: false, message: adminShippingErrorMessage(res.status, errorCode(body)) };
    }
    // Trust what the server stored; fall back to what we sent. { success: true, feeCents }
    const parsed = parseAdminShipping(body);
    return { ok: true, feeCents: parsed?.feeCents === undefined ? feeCents : parsed.feeCents };
  } catch {
    return { ok: false, message: "You look offline. Try again when you're connected." };
  }
}

// ------------------------------------------------------ checkout errors ----

export type CheckoutShippingError = { message: string; field?: ShippingFieldKey; code?: string };

/** Map a server `field` path onto a form field. */
export function mapServerField(field: string | null): ShippingFieldKey | undefined {
  if (!field) return undefined;
  if (field === "fulfilment") return "fulfilment";
  if (field === "buyer.phone" || field === "phone") return "phone";
  if (field === "feeCents") return undefined;
  const m = field.match(/^delivery_address(?:\.(.+))?$/);
  if (m) {
    const sub = (m[1] ?? "line1") as ShippingFieldKey;
    return SHIPPING_FIELD_ORDER.includes(sub) || sub === "line1" ? (sub === "country" ? "country" : sub) : "line1";
  }
  return undefined;
}

/**
 * A coded checkout refusal: our own copy, never the server's text.
 * Unknown or missing codes return null so the caller can use the legacy path
 * (409 {error} from priceCart, or coupon {error, coupon}).
 */
export function checkoutShippingError(status: number, body: unknown): CheckoutShippingError | null {
  const code = errorCode(body);
  const field = mapServerField(errorField(body));
  switch (code) {
    case "delivery_unavailable":
      return { message: SHIPPING_COPY.unavailable, field: field ?? "fulfilment", code: "delivery_unavailable" };
    case "address_required": {
      const raw = errorField(body);
      const f = field ?? "line1";
      const message = !raw || raw === "delivery_address" ? SHIPPING_COPY.address : messageForAddressRequired(f);
      return { message, field: f };
    }
    case "invalid_address":
      return { message: field === "line2" || field === "line1" ? SHIPPING_COPY.tooLongLine : field === "suburb" || field === "city" ? SHIPPING_COPY.tooLongCity : SHIPPING_COPY.address, field: field ?? "line1" };
    case "invalid_country":
      return { message: SHIPPING_COPY.country, field: "country" };
    case "invalid_province":
      return { message: SHIPPING_COPY.province, field: "province" };
    case "invalid_postal_code":
      return { message: SHIPPING_COPY.postal_code, field: "postal_code" };
    case "phone_required":
      return { message: SHIPPING_COPY.phoneMissing, field: "phone" };
    case "invalid_phone":
      return { message: SHIPPING_COPY.phoneBad, field: "phone" };
    case "db_error":
      return { message: "We couldn't start checkout. Try again in a moment." };
  }
  if (status === 429) return { message: "Too many tries. Wait a few minutes and try again." };
  if (status >= 500) return { message: "We couldn't start checkout. Try again in a moment." };
  if (code) return { message: "We couldn't start checkout. Check your details and try again.", field };
  return null;
}

/** Clean up a slightly sloppy helper above: address_required messages by field. */
export function messageForAddressRequired(field?: ShippingFieldKey): string {
  if (field === "line1") return SHIPPING_COPY.line1;
  if (field === "city") return SHIPPING_COPY.city;
  if (field === "province") return SHIPPING_COPY.province;
  if (field === "postal_code") return SHIPPING_COPY.postal_code;
  if (field === "phone") return SHIPPING_COPY.phoneMissing;
  return SHIPPING_COPY.address;
}
