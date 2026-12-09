import { readerShareCard } from "@/lib/store-share/reader-share";
import { OG_SIZE } from "@/lib/og/defaults";

export const runtime = "nodejs";
// Static: rendered once at build (fonts read from disk at build time),
// then served as a cached file. No per-request work, no cold-start font read.
export const dynamic = "force-static";
export const alt = "Fire & Fragrance South Africa";
export const size = OG_SIZE;
export const contentType = "image/png";

/** Private / token-gated library and reader routes. Generic default
 *  card only — no product name, no cover, no token. */
export default async function Image() {
  return readerShareCard();
}
