import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COVER_MAX_BYTES,
  coverBytesForPublishedProduct,
  isRemoteCoverUrl,
  isSafeStorageKey,
} from "./cover-bytes";

vi.mock("@/services/store", () => ({
  getActiveAsset: vi.fn(),
  getPage: vi.fn(),
}));

import { getActiveAsset, getPage } from "@/services/store";

const png = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
]);

function blobOf(bytes: Buffer, size?: number): Blob {
  const file = new Blob([new Uint8Array(bytes)]);
  if (size != null) Object.defineProperty(file, "size", { value: size });
  return file;
}

function clientWithBuckets(buckets: Record<string, Record<string, Blob | null>>) {
  return {
    storage: {
      from(bucket: string) {
        return {
          async download(path: string) {
            const file = buckets[bucket]?.[path] ?? null;
            return { data: file, error: file ? null : { message: "missing" } };
          },
        };
      },
    },
  };
}

const published = {
  id: "11111111-1111-4111-8111-111111111111",
  status: "published" as const,
  cover_image_url: null as string | null,
};

afterEach(() => {
  vi.mocked(getActiveAsset).mockReset();
  vi.mocked(getPage).mockReset();
});

describe("cover path guards", () => {
  it("treats full URLs as remote and rejects them as storage keys", () => {
    for (const url of [
      "https://evil.example/x.png",
      "http://localhost/x",
      "https://thodakhvkcodfystnkxa.supabase.co/storage/v1/object/public/store-covers/x",
      "javascript:alert(1)",
    ]) {
      expect(isRemoteCoverUrl(url), url).toBe(true);
      expect(isSafeStorageKey(url), url).toBe(false);
    }
  });

  it("rejects traversal, absolute paths and userinfo-looking keys", () => {
    for (const path of ["../secret", "/etc/passwd", "foo/../bar", "a\\b", "user@host/x"]) {
      expect(isSafeStorageKey(path), path).toBe(false);
    }
    expect(isSafeStorageKey("yearend/cover.webp")).toBe(true);
  });
});

describe("coverBytesForPublishedProduct", () => {
  it("returns nothing for an unpublished product", async () => {
    const admin = clientWithBuckets({
      "store-covers": { "x/cover.webp": blobOf(png) },
    });
    const bytes = await coverBytesForPublishedProduct(admin, {
      ...published,
      status: "draft",
      cover_image_url: "x/cover.webp",
    });
    expect(bytes).toBeNull();
  });

  it("downloads a storage-key cover and refuses a remote URL without fetching it", async () => {
    const download = vi.fn(async () => ({ data: blobOf(png), error: null }));
    const admin = {
      storage: { from: () => ({ download }) },
    };
    const fromKey = await coverBytesForPublishedProduct(admin, {
      ...published,
      cover_image_url: "x/cover.webp",
    });
    expect(fromKey?.kind).toBe("png");
    expect(download).toHaveBeenCalledWith("x/cover.webp");

    download.mockClear();
    vi.mocked(getActiveAsset).mockResolvedValue({ data: null } as never);
    const fromUrl = await coverBytesForPublishedProduct(admin, {
      ...published,
      cover_image_url: "https://evil.example/x.png",
    });
    expect(fromUrl).toBeNull();
    expect(download).not.toHaveBeenCalled();
  });

  it("uses preview page 1 from store-pages, and never a non-preview page", async () => {
    const pagePng = blobOf(png);
    const admin = clientWithBuckets({
      "store-pages": { "assets/page-1.webp": pagePng },
    });
    vi.mocked(getActiveAsset).mockResolvedValue({
      data: { id: "asset-1", is_active: true, status: "ready" },
    } as never);
    vi.mocked(getPage).mockResolvedValue({
      data: {
        asset_id: "asset-1",
        page_no: 1,
        is_preview: true,
        path: "assets/page-1.webp",
      },
    } as never);
    const preview = await coverBytesForPublishedProduct(admin, published);
    expect(preview?.kind).toBe("png");

    vi.mocked(getPage).mockResolvedValue({
      data: {
        asset_id: "asset-1",
        page_no: 1,
        is_preview: false,
        path: "assets/page-1.webp",
      },
    } as never);
    const privatePage = await coverBytesForPublishedProduct(admin, published);
    expect(privatePage).toBeNull();
  });

  it("rejects an oversize blob and a non-raster payload", async () => {
    const oversize = blobOf(png, COVER_MAX_BYTES + 1);
    const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>");
    const admin = clientWithBuckets({
      "store-covers": {
        big: oversize,
        logo: blobOf(svg),
      },
    });
    vi.mocked(getActiveAsset).mockResolvedValue({ data: null } as never);
    expect(
      await coverBytesForPublishedProduct(admin, {
        ...published,
        cover_image_url: "big",
      })
    ).toBeNull();
    expect(
      await coverBytesForPublishedProduct(admin, {
        ...published,
        cover_image_url: "logo",
      })
    ).toBeNull();
  });
});
