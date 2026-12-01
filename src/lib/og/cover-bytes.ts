import type { StoreClient } from "@/lib/store/db";
import type { StoreAsset, StoreAssetPage, StoreProduct } from "@/lib/store/types";
import { getActiveAsset, getPage } from "@/services/store";
import {
  LOGO_FETCH_TIMEOUT_MS,
  LOGO_MAX_BYTES,
  fetchAllowedStorageObject,
  isSafeStorageKey,
  sniffImageMagic,
} from "@/lib/og/safe-logo";

/** Same as `@/lib/store/cover` COVER_PAGE — kept local so this
 *  module can be unit-tested without importing `server-only`. */
export const COVER_PAGE = 1;

/** Pinned buckets. A storage key is always read from one of these,
 *  never from a bucket the key itself might try to name. */
export const STORE_COVERS_BUCKET = "store-covers";
export const STORE_PAGES_BUCKET = "store-pages";

export const COVER_SIGN_TTL_SECONDS = 60;

export const COVER_MAX_BYTES = LOGO_MAX_BYTES;

export { isSafeStorageKey };

export type RasterKind = "jpeg" | "png" | "webp";

export type CoverBytes = {
  bytes: Buffer;
  kind: RasterKind;
};

/** A cover column that is a full URL is not downloaded here. A remote
 *  `cover_image_url` is skipped and we try preview page 1 instead. */
export function isRemoteCoverUrl(value: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(value.trim());
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), ms);
      promise.then(
        (value) => resolve(value),
        (error) => reject(error)
      );
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Both store-covers and store-pages are private buckets, so we mint a
 * short-lived signed object URL and fetch it with the hardened helper
 * (timeout, no redirects, streaming size cap, magic bytes). The image
 * request carries no service-role header — only the signed token in
 * the query string.
 */
async function signedCoverBytes(
  admin: StoreClient,
  bucket: typeof STORE_COVERS_BUCKET | typeof STORE_PAGES_BUCKET,
  key: string
): Promise<CoverBytes | null> {
  if (!isSafeStorageKey(key)) return null;
  let signedUrl: string | undefined;
  try {
    const signed = await withTimeout(
      admin.storage.from(bucket).createSignedUrl(key, COVER_SIGN_TTL_SECONDS) as Promise<{
        data: { signedUrl?: string } | null;
      }>,
      LOGO_FETCH_TIMEOUT_MS
    );
    signedUrl = signed.data?.signedUrl;
  } catch {
    return null;
  }
  if (!signedUrl) return null;
  const raw = await fetchAllowedStorageObject(signedUrl, { bucket });
  if (!raw) return null;
  const kind = sniffImageMagic(raw);
  if (!kind) return null;
  return { bytes: raw, kind };
}

type CoverProduct = Pick<StoreProduct, "id" | "status" | "cover_image_url">;

/**
 * Bytes of a published product's public cover, for compositing into a
 * 1200×630 card. Sources, in order:
 *   1. `store-covers` when `cover_image_url` is a storage key (not a URL);
 *   2. page 1 of the active asset, only if that page is a public preview.
 *
 * Never returns a signed `/api/store/page` URL (those carry a token).
 * Never signs or downloads a non-preview (reader) page.
 * Never HTTP-fetches a user-controlled URL.
 * Cover object bytes are read only through `fetchAllowedStorageObject`.
 */
export async function coverBytesForPublishedProduct(
  admin: StoreClient,
  product: CoverProduct
): Promise<CoverBytes | null> {
  if (product.status !== "published") return null;

  const raw = product.cover_image_url?.trim() ?? "";
  if (raw && isSafeStorageKey(raw)) {
    const cover = await signedCoverBytes(admin, STORE_COVERS_BUCKET, raw);
    if (cover) return cover;
  }

  try {
    const { data: asset } = await getActiveAsset(admin, product.id);
    if (!asset || !asset.is_active || asset.status !== "ready") return null;
    const { data: page } = await getPage(admin, asset.id, COVER_PAGE);
    const preview = page as Pick<
      StoreAssetPage,
      "asset_id" | "page_no" | "is_preview" | "path"
    > | null;
    if (
      !preview ||
      preview.asset_id !== (asset as StoreAsset).id ||
      preview.page_no !== COVER_PAGE ||
      preview.is_preview !== true ||
      !isSafeStorageKey(preview.path)
    ) {
      return null;
    }
    return await signedCoverBytes(admin, STORE_PAGES_BUCKET, preview.path);
  } catch {
    return null;
  }
}
