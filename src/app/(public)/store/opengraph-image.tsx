import { OG_SIZE } from "@/lib/og/defaults";
import { storeIndexOgCard } from "@/lib/og/store-card";

export const runtime = "nodejs";
export const revalidate = 3600;
export const alt = "Store · Fire & Fragrance";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  return storeIndexOgCard();
}
