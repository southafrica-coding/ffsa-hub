import type { Metadata } from "next";
import { defaultOgCard } from "@/lib/og/default-card";
import { jpegResponse, toOgJpeg } from "@/lib/og/og-jpeg";
import { coverBytesForPublishedProduct } from "@/lib/og/cover-bytes";
import { storeProductOgCard } from "@/lib/og/store-card";
import type { StoreClient } from "@/lib/store/db";
import type { StoreProduct } from "@/lib/store/types";
import { publicStoreListing } from "./public-visibility";

export const PRODUCT_UNAVAILABLE_TITLE = "Store";
export const PRODUCT_UNAVAILABLE_DESCRIPTION =
  "This product is not available.";

const DEFAULT_PRODUCT_DESCRIPTION =
  "Read in your browser, or collect at the base.";

/** Metadata for /store/p/[slug]. Hidden products get generic copy and
 *  no cover. Listed products keep their title and subtitle. */
export function storeProductShareMetadata(
  product: Pick<StoreProduct, "title" | "subtitle" | "status"> | null | undefined
): Metadata {
  const listing = publicStoreListing(product);
  if (listing.kind === "hidden") {
    return {
      title: PRODUCT_UNAVAILABLE_TITLE,
      description: PRODUCT_UNAVAILABLE_DESCRIPTION,
      openGraph: {
        title: PRODUCT_UNAVAILABLE_TITLE,
        description: PRODUCT_UNAVAILABLE_DESCRIPTION,
      },
      twitter: {
        card: "summary_large_image",
        title: PRODUCT_UNAVAILABLE_TITLE,
        description: PRODUCT_UNAVAILABLE_DESCRIPTION,
      },
    };
  }
  const title = listing.product.title ?? "Store";
  const description =
    listing.product.subtitle?.trim() || DEFAULT_PRODUCT_DESCRIPTION;
  return {
    title,
    description,
    openGraph: { title, description },
    twitter: { card: "summary_large_image", title, description },
  };
}

/** Image for /store/p/[slug]/opengraph-image. Hidden products get the
 *  generic branded default card, not a typographic card of the title. */
export async function storeProductShareCard(
  product: StoreProduct | null | undefined,
  admin?: StoreClient
) {
  const listing = publicStoreListing(product);
  if (listing.kind === "hidden") {
    const { body } = await toOgJpeg(await (await defaultOgCard()).arrayBuffer());
    return jpegResponse(body);
  }
  const cover = admin
    ? await coverBytesForPublishedProduct(admin, listing.product)
    : null;
  const description =
    listing.product.subtitle?.trim() || "Read in your browser";
  return storeProductOgCard({
    title: listing.product.title,
    meta: description,
    cover,
  });
}
