import { createClient } from "@/lib/supabase/server";
import { tryStoreAdminClient } from "@/lib/store/db";
import { getProductBySlug } from "@/services/store";
import type { StoreProduct } from "@/lib/store/types";
import { storeProductShareCard } from "@/lib/store-share/product-share";
import { OG_SIZE } from "@/lib/og/defaults";
import { STORE_PRODUCT_OG_CONTENT_TYPE } from "@/lib/og/store-card";

export const runtime = "nodejs";
export const revalidate = 3600;
export const alt = "Fire & Fragrance Store";
export const size = OG_SIZE;
export const contentType = STORE_PRODUCT_OG_CONTENT_TYPE;

export default async function Image({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const supabase = await createClient();
  const { data } = await getProductBySlug(supabase, slug);
  return storeProductShareCard(data as StoreProduct | null, tryStoreAdminClient());
}
