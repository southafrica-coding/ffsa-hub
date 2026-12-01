import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ALLOWED_LOGO_HOST,
  LOGO_MAX_BYTES,
  fetchAllowedLogo,
  isAllowedLogoUrl,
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
