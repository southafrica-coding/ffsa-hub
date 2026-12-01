import { OG_SIZE } from "@/lib/og/defaults";
import { storeIndexOgCard } from "@/lib/og/store-card";

export const runtime = "nodejs";
// Static: rendered once at build (fonts read from disk at build time),
// then served as a cached file. No per-request work, no cold-start font read.
export const dynamic = "force-static";
export const alt = "Store · Fire & Fragrance";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  return storeIndexOgCard();
}
