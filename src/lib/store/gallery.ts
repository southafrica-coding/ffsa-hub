// ============================================================
// Store — extra product photos (stopgap)
// ============================================================
// A product has ONE uploaded cover (store_products.cover_image_url, a single
// path in private storage), so there is nowhere to keep more photos yet.
// Until Hub Data adds a proper place for them (see the PR description), the
// photos for the products that have several live here, keyed by product slug,
// as small pre-cropped files in public/store/photos/.
//
// Every file is cropped to the cover frame's own shape (210 × 297) with the
// subject filling most of it, so it shows whole at any size. The FIRST photo
// of a product is its main cover: the product card on /store and the first
// slide of the product-page gallery.
//
// Pure data (no server-only), so client and server components can share it.
// ============================================================

export type ProductPhoto = {
  /** Path under /public. */
  src: string;
  /** What the photo shows, for screen readers and as the thumbnail label. */
  alt: string;
};

const DIR = "/store/photos";

const CREAM_FRONT: ProductPhoto = { src: `${DIR}/cap-cream-front.webp`, alt: "FFSA cap in cream and navy, front, with the Calling All Laborers patch" };
const CREAM_SIDE: ProductPhoto = { src: `${DIR}/cap-cream-side.webp`, alt: "The cream and navy cap held up, showing FFSA on the side" };
const BROWN_FRONT: ProductPhoto = { src: `${DIR}/cap-brown-front.webp`, alt: "FFSA cap in brown, front, with Calling All Laborers in orange" };
const BROWN_WORN: ProductPhoto = { src: `${DIR}/cap-brown-worn.webp`, alt: "The brown cap being worn" };
// Both caps are in these two, so both hats show them.
const BACKS_CLOSE: ProductPhoto = { src: `${DIR}/caps-backs-close.webp`, alt: "Close-up of the backs of the caps: Who will go? and Jesus is calling" };
const BACKS_STACK: ProductPhoto = { src: `${DIR}/caps-backs-stack.webp`, alt: "Both caps stacked, backs showing" };

const PHOTOS_BY_SLUG: Record<string, readonly ProductPhoto[]> = {
  "ffsa-cap-cream": [CREAM_FRONT, CREAM_SIDE, BACKS_CLOSE, BACKS_STACK],
  "ffsa-cap-brown": [BROWN_FRONT, BROWN_WORN, BACKS_CLOSE, BACKS_STACK],
};

/** The photos for a product, main cover first, or null when it has none here (use its uploaded cover). */
export function productPhotosFor(slug: string): readonly ProductPhoto[] | null {
  return PHOTOS_BY_SLUG[slug] ?? null;
}

/** The main cover from the mapping, or null (use the uploaded cover). */
export function mainPhotoSrcFor(slug: string): string | null {
  return PHOTOS_BY_SLUG[slug]?.[0]?.src ?? null;
}

/** Every mapped photo path, for tests. */
export function allMappedPhotoSrcs(): string[] {
  return [...new Set(Object.values(PHOTOS_BY_SLUG).flatMap((list) => list.map((p) => p.src)))];
}
