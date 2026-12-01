import { readerShareCard } from "@/lib/store-share/reader-share";
import { OG_SIZE } from "@/lib/og/defaults";

export const runtime = "nodejs";
export const revalidate = 3600;
export const alt = "Fire & Fragrance South Africa";
export const size = OG_SIZE;
export const contentType = "image/png";

/** Private / token-gated library and reader routes. Generic default
 *  card only — no product name, no cover, no token. */
export default async function Image() {
  return readerShareCard();
}
