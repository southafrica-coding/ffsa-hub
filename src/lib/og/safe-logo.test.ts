import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ALLOWED_LOGO_HOST,
  LOGO_MAX_BYTES,
  fetchAllowedLogo,
  fetchAllowedStorageObject,
  isAllowedLogoUrl,
  isAllowedStorageObjectUrl,
  isSafeStorageKey,
} from "./safe-logo";

const STORAGE = `https://${ALLOWED_LOGO_HOST}/storage/v1/object/public/event-logos/mark.png`;

function pngBytes(): Buffer {
  // 1×1 transparent PNG
  return Buffer.from(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
    "hex"
  );
}

function jpegBytes(): Buffer {
  // Minimal JPEG SOI + APP0-ish + EOI. Sharp doesn't need to decode these in URL tests.
  return Buffer.from("ffd8ffe000104a46494600010100000100010000ffd9", "hex");
}

function svgBytes(): Buffer {
  return Buffer.from(
    `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="red"/></svg>`
  );
}

function streamBody(chunks: Uint8Array[], totalHint?: number): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(c);
      controller.close();
    },
  });
  const headers: Record<string, string> = { "content-type": "image/png" };
  if (totalHint !== undefined) headers["content-length"] = String(totalHint);
  return new Response(stream, { status: 200, headers });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("isAllowedLogoUrl", () => {
  it("accepts an https storage object on the allowlisted host", () => {
    expect(isAllowedLogoUrl(STORAGE)).toBe(true);
    expect(
      isAllowedLogoUrl(
        `https://${ALLOWED_LOGO_HOST}/storage/v1/object/sign/event-logos/mark.png?token=abc`
      )
    ).toBe(true);
  });

  it("rejects disallowed hosts, including localhost and link-local metadata", () => {
    const banned = [
      "http://localhost/storage/v1/object/public/event-logos/mark.png",
      "https://localhost/storage/v1/object/public/event-logos/mark.png",
      "http://127.0.0.1/storage/v1/object/public/event-logos/mark.png",
      "https://127.0.0.1/storage/v1/object/public/event-logos/mark.png",
      "http://169.254.169.254/latest/meta-data/",
      "https://169.254.169.254/storage/v1/object/public/event-logos/mark.png",
      "https://evil.example/storage/v1/object/public/event-logos/mark.png",
      `https://${ALLOWED_LOGO_HOST}.evil.com/storage/v1/object/public/event-logos/mark.png`,
      `https://evil.${ALLOWED_LOGO_HOST}/storage/v1/object/public/event-logos/mark.png`,
    ];
    for (const url of banned) {
      expect(isAllowedLogoUrl(url), url).toBe(false);
    }
  });

  it("rejects userinfo / user@host even when the hostname is allowlisted", () => {
    const banned = [
      `https://user@${ALLOWED_LOGO_HOST}/storage/v1/object/public/event-logos/mark.png`,
      `https://user:pass@${ALLOWED_LOGO_HOST}/storage/v1/object/public/event-logos/mark.png`,
      `https://${ALLOWED_LOGO_HOST}@evil.com/storage/v1/object/public/event-logos/mark.png`,
    ];
    for (const url of banned) {
      expect(isAllowedLogoUrl(url), url).toBe(false);
    }
  });

  it("rejects non-https, non-storage paths, and credentials-in-path tricks", () => {
    expect(isAllowedLogoUrl(`http://${ALLOWED_LOGO_HOST}/storage/v1/object/public/x.png`)).toBe(
      false
    );
    expect(isAllowedLogoUrl(`https://${ALLOWED_LOGO_HOST}/not-storage/x.png`)).toBe(false);
    expect(isAllowedLogoUrl(`https://${ALLOWED_LOGO_HOST}/storage/v1/x.png`)).toBe(false);
    expect(isAllowedLogoUrl("not a url")).toBe(false);
  });
});

describe("fetchAllowedLogo", () => {
  it("does not call fetch for a disallowed host", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchAllowedLogo("http://localhost/logo.png")).toBeNull();
    expect(await fetchAllowedLogo("http://169.254.169.254/latest/meta-data/")).toBeNull();
    expect(
      await fetchAllowedLogo(
        `https://user@${ALLOWED_LOGO_HOST}/storage/v1/object/public/event-logos/mark.png`
      )
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("treats any 3xx redirect as failure", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: {
          Location: "https://evil.example/logo.png",
          "content-type": "image/png",
        },
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchAllowedLogo(STORAGE)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.redirect).toBe("manual");
  });

  it("rejects an oversize body even when content-length is missing or lying", async () => {
    const oversize = new Uint8Array(LOGO_MAX_BYTES + 1);
    oversize[0] = 0x89;
    oversize[1] = 0x50;
    oversize[2] = 0x4e;
    oversize[3] = 0x47;
    // Stream in chunks so the cap is enforced while reading, not via a single arrayBuffer.
    const chunk = 256 * 1024;
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < oversize.length; i += chunk) {
      chunks.push(oversize.subarray(i, Math.min(i + chunk, oversize.length)));
    }
    const fetchMock = vi.fn().mockResolvedValue(streamBody(chunks));
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchAllowedLogo(STORAGE)).toBeNull();

    // Declared length already over the cap — fail before trusting the header alone
    // would still be verified by a too-small header + huge body (lying length).
    const lying = vi.fn().mockResolvedValue(streamBody(chunks, 128));
    vi.stubGlobal("fetch", lying);
    expect(await fetchAllowedLogo(STORAGE)).toBeNull();
  }, 20_000);

  it("rejects SVG, even if the content-type claims to be a bitmap", async () => {
    const asSvg = new Response(new Uint8Array(svgBytes()), {
      status: 200,
      headers: { "content-type": "image/svg+xml" },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(asSvg));
    expect(await fetchAllowedLogo(STORAGE)).toBeNull();

    const disguised = new Response(new Uint8Array(svgBytes()), {
      status: 200,
      headers: { "content-type": "image/png" },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(disguised));
    expect(await fetchAllowedLogo(STORAGE)).toBeNull();
  });

  it("returns bytes for an allowlisted PNG with matching magic", async () => {
    const png = pngBytes();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(new Uint8Array(png), { status: 200, headers: { "content-type": "image/png" } })
      )
    );
    const got = await fetchAllowedLogo(STORAGE);
    expect(got).not.toBeNull();
    expect(got?.equals(png)).toBe(true);
  });

  it("rejects a type/magic mismatch", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(new Uint8Array(jpegBytes()), { status: 200, headers: { "content-type": "image/png" } })
      )
    );
    expect(await fetchAllowedLogo(STORAGE)).toBeNull();
  });
});


const COVER = `https://${ALLOWED_LOGO_HOST}/storage/v1/object/sign/store-covers/yearend/cover.webp?token=t`;

describe("isSafeStorageKey", () => {
  it("rejects encoded traversal, double-encoding, backslash and an absolute URL", () => {
    for (const path of [
      "%2e%2e/store-pages/secret",
      "foo/%2e%2e/bar",
      "foo/%2e%2e/%2e%2e/store-pages/secret",
      "foo%2f%2e%2e%2fstore-pages%2fsecret",
      "%2E%2E",
      "%2Fetc/passwd",
      "foo%2Fbar",
      "%252e%252e/store-pages/secret",
      "foo%252f%252e%252e",
      "a\\b",
      "foo\\..\\bar",
      "https://evil.example/x.png",
      "https://thodakhvkcodfystnkxa.supabase.co/storage/v1/object/public/store-covers/x",
    ]) {
      expect(isSafeStorageKey(path), path).toBe(false);
    }
  });

  it("rejects query, hash, leading slash, NUL and control characters", () => {
    for (const path of [
      "foo.png?x=1",
      "foo.png#frag",
      "/etc/passwd",
      "foo.png\0.jpg",
      "foo\0bar.webp",
      "foo\nbar.webp",
      "foo\tbar.webp",
      "../secret",
      "foo/../bar",
    ]) {
      expect(isSafeStorageKey(path), path).toBe(false);
    }
    expect(isSafeStorageKey("yearend/cover.webp")).toBe(true);
  });
});

describe("isAllowedStorageObjectUrl bucket pin", () => {
  it("requires the exact bucket when one is passed", () => {
    expect(isAllowedStorageObjectUrl(COVER, "store-covers")).toBe(true);
    expect(isAllowedStorageObjectUrl(COVER, "store-pages")).toBe(false);
    expect(
      isAllowedStorageObjectUrl(
        `https://${ALLOWED_LOGO_HOST}/storage/v1/object/sign/store-pages/assets/page-1.webp?token=t`,
        "store-covers"
      )
    ).toBe(false);
  });
});

describe("fetchAllowedStorageObject", () => {
  it("returns null when the request hangs past the timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          const fail = () => reject(new DOMException("aborted", "AbortError"));
          if (init?.signal?.aborted) fail();
          else init?.signal?.addEventListener("abort", fail, { once: true });
        })
      )
    );
    const started = Date.now();
    expect(await fetchAllowedLogo(STORAGE, { timeoutMs: 40 })).toBeNull();
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it("a hung fetch past the timeout falls back with no unhandled rejection", async () => {
    const rejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      rejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      vi.stubGlobal(
        "fetch",
        vi.fn((_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            const fail = () =>
              reject(new DOMException("The operation was aborted.", "AbortError"));
            if (init?.signal?.aborted) fail();
            else init?.signal?.addEventListener("abort", fail, { once: true });
          })
        )
      );
      expect(
        await fetchAllowedStorageObject(STORAGE, { timeoutMs: 40 })
      ).toBeNull();
      await new Promise((r) => setTimeout(r, 80));
      expect(rejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("aborts a slow-drip body within the timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
        const signal = init?.signal;
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            try {
              controller.enqueue(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
              while (!signal?.aborted) {
                await new Promise((r) => setTimeout(r, 25));
                controller.enqueue(new Uint8Array([0x00]));
              }
            } catch {
              /* aborted */
            } finally {
              try {
                controller.close();
              } catch {
                /* already closed */
              }
            }
          },
        });
        return Promise.resolve(
          new Response(stream, { status: 200, headers: { "content-type": "image/png" } })
        );
      })
    );
    const started = Date.now();
    expect(await fetchAllowedLogo(STORAGE, { timeoutMs: 80 })).toBeNull();
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it("does not follow a redirect, so extra headers never leave the host", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { Location: "https://evil.example/logo.png", "content-type": "image/png" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(
      await fetchAllowedStorageObject(COVER, {
        bucket: "store-covers",
        headers: { Authorization: "Bearer service-role-secret" },
      })
    ).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(calledUrl)).toContain(ALLOWED_LOGO_HOST);
    expect(String(calledUrl)).not.toContain("evil.example");
    expect(init.redirect).toBe("manual");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer service-role-secret");
  });

  it("does not attach headers or call fetch when the URL is not our storage host", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(
      await fetchAllowedStorageObject("https://evil.example/store-covers/x", {
        bucket: "store-covers",
        headers: { Authorization: "Bearer service-role-secret" },
      })
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an oversize response that has no Content-Length", async () => {
    const oversize = new Uint8Array(LOGO_MAX_BYTES + 1);
    oversize[0] = 0x89;
    oversize[1] = 0x50;
    oversize[2] = 0x4e;
    oversize[3] = 0x47;
    const chunk = 256 * 1024;
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < oversize.length; i += chunk) {
      chunks.push(oversize.subarray(i, Math.min(i + chunk, oversize.length)));
    }
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(streamBody(chunks)));
    expect(await fetchAllowedLogo(STORAGE)).toBeNull();
  }, 20_000);

  it("rejects a cover URL that names a different bucket", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(
      await fetchAllowedStorageObject(
        `https://${ALLOWED_LOGO_HOST}/storage/v1/object/sign/store-pages/secret.webp?token=t`,
        { bucket: "store-covers" }
      )
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
