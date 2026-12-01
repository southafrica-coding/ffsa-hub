import type { StoreClient } from "@/lib/store/db";
import type { StoreAsset, StoreAssetPage, StoreProduct } from "@/lib/store/types";
import { getActiveAsset, getPage } from "@/services/store";

/** Max bytes we'll accept from our own storage buckets when compositing
 *  a cover into a card. Mirrors the 5 MiB cap used for logo fetches. */
/** Same as `@/lib/store/cover` COVER_PAGE — kept local so this
 *  module can be unit-tested without importing `server-only`. */
export const COVER_PAGE = 1;

export const COVER_MAX_BYTES = 5 * 1024 * 1024;

export type RasterKind = "jpeg" | "png" | "webp";

export type CoverBytes = {
  bytes: Buffer;
  kind: RasterKind;
};

function sniffRaster(bytes: Uint8Array): RasterKind | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "webp";
  }
  return null;
}

/** A cover column that is a full URL is not downloaded here. Doing so
 *  would need the hardened allowlisted fetch from the event-cards PR
 *  (#809, `safe-logo.ts`). We skip it and try preview page 1 instead. */
export function isRemoteCoverUrl(value: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(value.trim());
}

/** Only relative storage keys, no traversal or absolute paths. */
export function isSafeStorageKey(value: string): boolean {
  const path = value.trim();
  if (!path || isRemoteCoverUrl(path)) return false;
  if (path.startsWith("/") || path.startsWith("\\")) return false;
  if (path.includes("..") || path.includes("\\")) return false;
  if (path.includes("://") || path.includes("@")) return false;
  return true;
}

async function blobToCover(file: Blob | null | undefined): Promise<CoverBytes | null> {
  if (!file) return null;
  if (typeof file.size === "number" && file.size > COVER_MAX_BYTES) return null;
  const buf = Buffer.from(await file.arrayBuffer());
  if (buf.byteLength === 0 || buf.byteLength > COVER_MAX_BYTES) return null;
  const kind = sniffRaster(buf);
  if (!kind) return null;
  return { bytes: buf, kind };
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
 */
export async function coverBytesForPublishedProduct(
  admin: StoreClient,
  product: CoverProduct
): Promise<CoverBytes | null> {
  if (product.status !== "published") return null;

  const raw = product.cover_image_url?.trim() ?? "";
  if (raw && isSafeStorageKey(raw)) {
    try {
      const { data: file } = await admin.storage.from("store-covers").download(raw);
      const cover = await blobToCover(file);
      if (cover) return cover;
    } catch {
      // Fall through to preview page 1.
    }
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
    const { data: file } = await admin.storage.from("store-pages").download(preview.path);
    return await blobToCover(file);
  } catch {
    return null;
  }
}
