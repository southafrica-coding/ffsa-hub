// ============================================================
// Store — the printed Year-End Review (a separate physical preorder)
// ============================================================
// The printed book is its own Store product, not a variant of the digital
// one: kind "physical", a preorder shipping from February 2027, R 320. It is
// collected at the base (see docs/store-printed-review.md). It must never
// turn into a digital grant, so it is kind "physical" (settle.ts gives
// physical items no library entitlement) with no gift and no code packs.
//
// The product row is staff data (/store/admin plus one SQL for the Xero item
// code), so nothing here creates it. This module only says:
//   * which product slug is the printed twin of which digital product;
//   * the one price it may be sold at (checked at checkout, see cart.ts);
//   * the buyer-facing words, in ONE place so the product page, the
//     digital page card, the Store grid and checkout all say the same thing.
// Pure and client-safe: no Node imports, no database.
// ============================================================

import { kindLabel } from "./catalogue";
import type { StoreProduct } from "./types";

/** R 320, in cents. The only price the printed Year-End Review may be sold at. */
export const PRINTED_EDITION_PRICE_CENTS = 32_000;
/** When copies exist. Month-level on purpose: nobody has promised a day. */
export const PRINTED_READY_LABEL = "February 2027";

/** digital product slug → its printed twin. */
const PRINTED_EDITIONS: Record<string, { slug: string }> = {
  yearendreview2026: { slug: "yearendreview2026-print" },
};

export function printedEditionSlugFor(digitalSlug: string): string | null {
  return PRINTED_EDITIONS[digitalSlug]?.slug ?? null;
}

export function digitalSlugForPrinted(printedSlug: string): string | null {
  return Object.entries(PRINTED_EDITIONS).find(([, v]) => v.slug === printedSlug)?.[0] ?? null;
}

export function isPrintedEditionSlug(slug: string): boolean {
  return digitalSlugForPrinted(slug) !== null;
}

type Checked = Pick<StoreProduct, "slug" | "kind" | "ships" | "allow_collect" | "allow_code_packs" | "is_preorder" | "preorder_ships_on" | "price_cents">;

/**
 * Why this product row can't be sold as the printed Year-End Review, or null
 * when it is right. `unitCents` is the price actually charged (a variant can
 * override the product price), default the product's own.
 *
 * Not a printed-edition slug: always null (nothing to check).
 */
export function printedEditionIssue(p: Checked, unitCents: number = p.price_cents): string | null {
  if (!isPrintedEditionSlug(p.slug)) return null;
  if (p.kind !== "physical") return "must be a physical product (so it never grants a digital copy)";
  if (!p.ships || !p.allow_collect) return "must be collectable";
  if (p.allow_code_packs) return "must not be sold in code packs";
  if (!p.is_preorder || !/^2027-02-\d{2}$/.test(p.preorder_ships_on ?? "")) return `must be a preorder shipping in ${PRINTED_READY_LABEL}`;
  if (p.price_cents !== PRINTED_EDITION_PRICE_CENTS || unitCents !== PRINTED_EDITION_PRICE_CENTS) return "must cost exactly R 320";
  return null;
}

/**
 * When a preorder is ready, as buyers should read it. The printed review is
 * month-only ("February 2027"); other preorders show their full date.
 * Null when the product isn't a dated preorder.
 */
export function preorderReadyLabel(p: Pick<StoreProduct, "slug" | "is_preorder" | "preorder_ships_on">): string | null {
  if (!p.is_preorder) return null;
  if (isPrintedEditionSlug(p.slug)) return PRINTED_READY_LABEL;
  if (!p.preorder_ships_on) return null;
  return new Date(`${p.preorder_ships_on}T12:00:00Z`).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" });
}

/** The chip on a product: "Printed book" for the printed review, else the kind ("Merch" would be wrong for a book). */
export function productKindLabel(p: Pick<StoreProduct, "slug" | "kind">): string {
  return isPrintedEditionSlug(p.slug) ? "Printed book" : kindLabel(p.kind);
}

// ── Buyer-facing words ──────────────────────────────────────

/** The headline. Said wherever a buyer is about to pay for the printed book. */
export const PRINTED_NOT_SHIPPED = `Printed copies can't be shipped until ${PRINTED_READY_LABEL}.`;

/** What paying now means. */
export const PRINTED_PAY_NOW = "You pay now to reserve your copy, and we'll email you when it's ready.";

/** Collect-only, unless staff have switched delivery on for the product. */
export const PRINTED_COLLECT = "For now it's collect-only, from the base in Potchefstroom (Toro Nations).";

/** The one line in the product's "what you get" list. */
export const PRINTED_LIST_LINE = `Ready from ${PRINTED_READY_LABEL}. Printed copies can't be shipped before then`;
