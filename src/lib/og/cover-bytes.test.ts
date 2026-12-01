import { afterEach, describe, expect, it, vi } from "vitest";
import { ALLOWED_LOGO_HOST, LOGO_MAX_BYTES } from "@/lib/og/safe-logo";
import {
  COVER_MAX_BYTES,
  STORE_COVERS_BUCKET,
  STORE_PAGES_BUCKET,
  coverBytesForPublishedProduct,
  isRemoteCoverUrl,
  isSafeStorageKey,
} from "./cover-bytes";

vi.mock("@/services/store", () => ({
  getActiveAsset: vi.fn(),
  getPage: vi.fn(),
}));

import { getActiveAsset, getPage } from "@/services/store";

const png = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex"
);

function signedUrl(bucket: string, path: string) {
  return `https://${ALLOWED_LOGO_HOST}/storage/v1/object/sign/${bucket}/${path}?token=t`;
}

function pngResponse() {
  return new Response(new Uint8Array(png), {
    status: 200,
    headers: { "content-type": "image/png" },
  });
}

function clientWithKeys(keys: Record<string, Record<string, boolean>>) {
  const signed: { bucket: string; path: string }[] = [];
  return {
    signed,
    storage: {
      from(bucket: string) {
        return {
          async createSignedUrl(path: string) {
            signed.push({ bucket, path });
            if (!keys[bucket]?.[path]) {
              return { data: null, error: { message: "missing" } };
            }
            return { data: { signedUrl: signedUrl(bucket, path) }, error: null };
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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

  it("rejects %2e%2e, %2F, double-encoding, backslash and an absolute URL", () => {
    for (const path of [
      "%2e%2e/store-pages/secret",
      "foo/%2e%2e/bar",
      "foo/%2e%2e/%2e%2e/store-pages/secret",
      "%2Fetc/passwd",
      "foo%2Fbar",
      "foo%2f%2e%2e%2fstore-pages%2fsecret",
      "%252e%252e/store-pages/secret",
      "foo%252f%252e%252e",
      "a\\b",
      "foo\\..\\bar",
      "https://evil.example/x.png",
      "https://thodakhvkcodfystnkxa.supabase.co/storage/v1/object/public/store-covers/x",
      "../secret",
      "/etc/passwd",
      "foo/../bar",
      "foo.png?x=1",
      "foo.png#frag",
      "foo.png\0.jpg",
    ]) {
      expect(isSafeStorageKey(path), path).toBe(false);
    }
    expect(isSafeStorageKey("yearend/cover.webp")).toBe(true);
  });
});

describe("coverBytesForPublishedProduct", () => {
  it("returns nothing for an unpublished product", async () => {
    const admin = clientWithKeys({
      [STORE_COVERS_BUCKET]: { "x/cover.webp": true },
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const bytes = await coverBytesForPublishedProduct(admin, {
      ...published,
      status: "draft",
      cover_image_url: "x/cover.webp",
    });
    expect(bytes).toBeNull();
    expect(admin.signed).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("signs and fetches a storage-key cover from store-covers only, and refuses a remote URL without fetching it", async () => {
    const admin = clientWithKeys({
      [STORE_COVERS_BUCKET]: { "x/cover.webp": true },
    });
    const fetchMock = vi.fn().mockResolvedValue(pngResponse());
    vi.stubGlobal("fetch", fetchMock);
    const fromKey = await coverBytesForPublishedProduct(admin, {
      ...published,
      cover_image_url: "x/cover.webp",
    });
    expect(fromKey?.kind).toBe("png");
    expect(admin.signed).toEqual([{ bucket: STORE_COVERS_BUCKET, path: "x/cover.webp" }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(signedUrl(STORE_COVERS_BUCKET, "x/cover.webp"));
    expect(init.redirect).toBe("manual");
    expect(new Headers(init.headers).get("Authorization")).toBeNull();

    fetchMock.mockClear();
    admin.signed.length = 0;
    vi.mocked(getActiveAsset).mockResolvedValue({ data: null } as never);
    const fromUrl = await coverBytesForPublishedProduct(admin, {
      ...published,
      cover_image_url: "https://evil.example/x.png",
    });
    expect(fromUrl).toBeNull();
    expect(admin.signed).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not sign or fetch an encoded-traversal cover key", async () => {
    const admin = clientWithKeys({
      [STORE_COVERS_BUCKET]: { "%2e%2e/store-pages/secret": true },
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(getActiveAsset).mockResolvedValue({ data: null } as never);
    const bytes = await coverBytesForPublishedProduct(admin, {
      ...published,
      cover_image_url: "%2e%2e/store-pages/secret",
    });
    expect(bytes).toBeNull();
    expect(admin.signed).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("pins the cover read to store-covers even if the key names store-pages", async () => {
    const admin = clientWithKeys({
      [STORE_COVERS_BUCKET]: { "store-pages/secret": true },
      [STORE_PAGES_BUCKET]: { secret: true },
    });
    const fetchMock = vi.fn().mockResolvedValue(pngResponse());
    vi.stubGlobal("fetch", fetchMock);
    const bytes = await coverBytesForPublishedProduct(admin, {
      ...published,
      cover_image_url: "store-pages/secret",
    });
    expect(bytes?.kind).toBe("png");
    expect(admin.signed).toEqual([
      { bucket: STORE_COVERS_BUCKET, path: "store-pages/secret" },
    ]);
    expect(admin.signed.some((s) => s.bucket === STORE_PAGES_BUCKET)).toBe(false);
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain(`/sign/${STORE_COVERS_BUCKET}/`);
    expect(url).not.toContain(`/sign/${STORE_PAGES_BUCKET}/`);
  });

  it("uses preview page 1 from store-pages, and never a non-preview page", async () => {
    const admin = clientWithKeys({
      [STORE_PAGES_BUCKET]: { "assets/page-1.webp": true },
    });
    const fetchMock = vi.fn().mockResolvedValue(pngResponse());
    vi.stubGlobal("fetch", fetchMock);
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
    expect(admin.signed).toEqual([
      { bucket: STORE_PAGES_BUCKET, path: "assets/page-1.webp" },
    ]);

    fetchMock.mockClear();
    admin.signed.length = 0;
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
    expect(admin.signed).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an oversize body and an SVG payload, and falls back rather than compositing them", async () => {
    const admin = clientWithKeys({
      [STORE_COVERS_BUCKET]: { big: true, logo: true },
    });
    vi.mocked(getActiveAsset).mockResolvedValue({ data: null } as never);

    const oversize = new Uint8Array(COVER_MAX_BYTES + 1);
    oversize[0] = 0x89;
    oversize[1] = 0x50;
    oversize[2] = 0x4e;
    oversize[3] = 0x47;
    const chunk = 256 * 1024;
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < oversize.length; i += chunk) {
      chunks.push(oversize.subarray(i, Math.min(i + chunk, oversize.length)));
    }
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const c of chunks) controller.enqueue(c);
        controller.close();
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(stream, { status: 200, headers: { "content-type": "image/png" } })
      )
    );
    expect(
      await coverBytesForPublishedProduct(admin, {
        ...published,
        cover_image_url: "big",
      })
    ).toBeNull();

    const svg = Buffer.from(
      `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>`
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(new Uint8Array(svg), {
          status: 200,
          headers: { "content-type": "image/png" },
        })
      )
    );
    expect(
      await coverBytesForPublishedProduct(admin, {
        ...published,
        cover_image_url: "logo",
      })
    ).toBeNull();
    expect(LOGO_MAX_BYTES).toBe(COVER_MAX_BYTES);
  }, 20_000);
});
