/**
 * The public product page's visibility rule (`load()` on
 * /store/p/[slug]): only a published product is listed. Draft,
 * archived, or missing products 404, so their share card and
 * metadata must stay generic.
 */
export type PublicStoreProduct = {
  title?: string | null;
  subtitle?: string | null;
  status?: string | null;
};

export type PublicStoreListing<T extends PublicStoreProduct> =
  | { kind: "listed"; product: T }
  | { kind: "hidden" };

export function publicStoreListing<T extends PublicStoreProduct>(
  product: T | null | undefined
): PublicStoreListing<T> {
  if (!product || product.status !== "published") return { kind: "hidden" };
  return { kind: "listed", product };
}
