// ============================================================
// Store — does an order include the printed Year-End Review?
// ============================================================
// Order lines carry a product id and a title, not a slug. The emails and the
// after-payment pages say one extra line ("Shipping and collection open on
// 15 February 2027.") for orders with the printed book, so they need to know.
// This is a read-only lookup of the printed product's id(s) by slug: no
// writes, no new column. It never throws: if the lookup fails the line is
// simply left out (an email must still send, a page must still render).
// ============================================================

import "server-only";
import { printedEditionSlugs } from "./printed-edition";
import type { StoreOrderItem } from "./types";

type Client = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Which of these product ids are the printed book. Empty on any error. */
export async function printedBookProductIds(client: Client, productIds: string[]): Promise<Set<string>> {
  const ids = [...new Set(productIds)].filter(Boolean);
  if (!ids.length) return new Set();
  try {
    const { data, error } = await client.from("store_products").select("id").in("id", ids).in("slug", printedEditionSlugs());
    if (error) throw error;
    return new Set(((data ?? []) as Array<{ id: string }>).map((r) => r.id));
  } catch (e) {
    console.error("[store/printed-order] lookup failed", e instanceof Error ? e.message : e);
    return new Set();
  }
}

/** True when any of these order lines is the printed book. */
export async function orderHasPrintedBook(client: Client, items: Array<Pick<StoreOrderItem, "product_id">>): Promise<boolean> {
  return (await printedBookProductIds(client, items.map((i) => i.product_id))).size > 0;
}
