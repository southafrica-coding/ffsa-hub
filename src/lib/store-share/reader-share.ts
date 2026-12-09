import { defaultOgCard } from "@/lib/og/default-card";

/**
 * /store/library and /store/library/[productId] are buyer-only (and
 * token-gated or private). A shared link must not name a product or
 * carry a token, and the image is the generic branded default card.
 */
export async function readerShareCard() {
  return defaultOgCard();
}
